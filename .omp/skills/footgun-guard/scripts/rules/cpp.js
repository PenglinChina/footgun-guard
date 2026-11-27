import { hits, lineOf } from '../engine/context.js';

// GuardList · C++ 7 条。
// 正则能判准的写成规则，判不准的一律落到 heuristic 并把"可能"写进 title；
// C++7 的有符号溢出需要数据流与优化级别的知识，诚实留在 manual。

// 花括号配对。masked 已剥掉注释与字符串，所以只数括号就够。
function braceBody(text, open) {
  if (text[open] !== '{') return null;
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}') {
      depth--;
      if (depth === 0) return { start: open + 1, end: i, text: text.slice(open + 1, i) };
    }
  }
  return null;
}

// 从 from 起取到当前块结束（最多 max 字符）：同名变量在不同函数里不算同一次释放。
function blockWindow(text, from, max) {
  let depth = 0;
  const limit = Math.min(text.length, from + max);
  for (let i = from; i < limit; i++) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}') {
      depth--;
      if (depth < 0) return text.slice(from, i);
    }
  }
  return text.slice(from, limit);
}

// line/col 指向 masked 里的偏移；snippet 永远取原文。
function at(ctx, offset, note) {
  const line = lineOf(ctx, offset);
  const before = ctx.masked.slice(0, offset);
  const col = offset - before.lastIndexOf('\n');
  const snippet = (ctx.lines[line - 1] || '').trim().slice(0, 200);
  return note ? { line, col, snippet: `${note} :: ${snippet}` } : { line, col, snippet };
}

function collector() {
  const out = [];
  const seen = new Set();
  return {
    out,
    push(hit) {
      const key = `${hit.line}:${hit.col}`;
      if (seen.has(key)) return;
      seen.add(key);
      out.push(hit);
    },
  };
}

export const rules = [
  {
    id: 'cpp-wild-pointer',
    listNo: 'CPP-1',
    lang: 'cpp',
    tier: 'heuristic',
    severity: 'error',
    title: '野指针：delete 之后继续使用，或裸指针声明后未赋值就解引用',
    fix: 'delete 后立刻 `p = nullptr;`，指针在声明处就初始化（`T* p = nullptr;`）；能用 `std::unique_ptr` 就不要裸指针。',
    ref: 'reference/cpp.md#cpp1',
    detect(ctx) {
      const { out, push } = collector();

      const freed = /\bdelete\s*(?:\[\s*\])?\s*([A-Za-z_]\w*)\s*;/g;
      let m;
      while ((m = freed.exec(ctx.masked)) !== null) {
        const name = m[1];
        const from = m.index + m[0].length;
        const window = blockWindow(ctx.masked, from, 600);
        const find = (re) => {
          const x = re.exec(window);
          return x ? x.index : Infinity;
        };
        // `Foo * p` 是声明、`a * p` 是乘法，都不是解引用：`*` 前面必须不是标识符
        const useAt = find(new RegExp(
          `\\b${name}\\s*(?:->|\\[|\\.)|(?:^|\\n|[^\\w\\s)\\]])[ \\t]*\\*\\s*${name}\\b|\\breturn\\s+\\*\\s*${name}\\b`,
        ));
        const againAt = find(new RegExp(`\\bdelete\\s*(?:\\[\\s*\\])?\\s*${name}\\s*;`));
        const assignAt = find(new RegExp(`\\b${name}\\s*=(?!=)`));
        if (againAt < Math.min(useAt, assignAt)) {
          push(at(ctx, from + againAt, `${name} 被 delete 两次`));
          continue;
        }
        if (useAt === Infinity) continue;
        // 指针被重新赋值后再用，指向的是新对象，不算释放后使用
        if (assignAt < useAt) continue;
        push(at(ctx, from + useAt, `${name} 在 delete 后仍被使用`));
      }

      // 只在"声明行紧跟着就解引用"时命中，避免"分支里稍后赋值"的误判
      const decl = /^[ \t]*(?:const\s+)?(?:[A-Za-z_]\w*\s*::\s*)*[A-Za-z_]\w*(?:\s*<[^;{}()]*>)?\s*\*+\s*(?:const\s+)?([A-Za-z_]\w*)\s*;[ \t]*$/gm;
      while ((m = decl.exec(ctx.masked)) !== null) {
        const name = m[1];
        const line = lineOf(ctx, m.index);
        for (let i = line; i < Math.min(ctx.maskedLines.length, line + 3); i++) {
          const next = ctx.maskedLines[i].trim();
          if (!next) continue;
          const deref = new RegExp(`^(?:\\*\\s*${name}\\b|${name}\\s*(?:->|\\[))`);
          if (deref.test(next)) {
            push({ line: i + 1, col: 1, snippet: `${name} 声明后未赋值就解引用 :: ${(ctx.lines[i] || '').trim().slice(0, 180)}` });
          }
          break;
        }
      }
      return out;
    },
  },
  {
    id: 'cpp-new-without-delete',
    listNo: 'CPP-2',
    lang: 'cpp',
    tier: 'heuristic',
    severity: 'warning',
    title: 'new 之后没有对应的 delete：每次执行都泄漏一块内存，delete[] 与 delete 用错还是未定义行为',
    fix: '用 `std::unique_ptr<T>` / `std::make_unique<T>` 持有；必须裸 new 时让所有权在一个对象的析构里释放，并在注释里写明谁释放。',
    ref: 'reference/cpp.md#cpp2',
    detect(ctx) {
      const { out, push } = collector();
      const alloc = /\b([A-Za-z_][\w:<>,\s]*?)\s*\*\s*(?:const\s+)?([A-Za-z_]\w*)\s*=\s*new\b(\s*\[[^\]]*\])?/g;
      let m;
      while ((m = alloc.exec(ctx.masked)) !== null) {
        const name = m[2];
        const isArray = Boolean(m[3]);
        const rest = ctx.masked.slice(m.index + m[0].length);
        const del = new RegExp(`\\bdelete\\s*(\\[\\s*\\])?\\s*${name}\\s*;`).exec(rest);
        if (del && Boolean(del[1]) === isArray) continue;
        if (del) {
          push(at(ctx, m.index, `${name} 用 ${isArray ? 'new[]' : 'new'} 分配却用 delete${isArray ? '' : '[]'} 释放`));
          continue;
        }
        // 所有权可能已经转交出去的情况一律不报，宁漏勿误
        if (/\b(?:unique_ptr|shared_ptr|make_unique|make_shared)\b|\.\s*reset\s*\(/.test(rest.slice(0, 400))) continue;
        if (new RegExp(`\\breturn\\s+${name}\\b`).test(rest)) continue;
        if (new RegExp(`\\(\\s*(?:[^()]*,\\s*)?${name}\\s*[,)]`).test(rest)) continue;
        push(at(ctx, m.index, `new 出来的 ${name} 没有对应 delete，每次执行都泄漏`));
      }
      return out;
    },
  },
  {
    id: 'cpp-iterator-invalidation',
    listNo: 'CPP-3',
    lang: 'cpp',
    tier: 'heuristic',
    severity: 'error',
    title: '迭代器失效：容器扩容或删除元素后继续使用旧迭代器，是未定义行为（可能读到已释放内存）',
    fix: '扩容/删除后重新取迭代器；删除循环用 `it = v.erase(it)`，或先收集索引再删；遍历中不修改容器就先把修改攒起来。',
    ref: 'reference/cpp.md#cpp3',
    detect(ctx) {
      const { out, push } = collector();
      let m;

      const bind = /(?:^|[;{(]\s*)(?:auto|(?:const\s+)?[A-Za-z_][\w:<>,\s]*?::(?:const_)?iterator)\s+([A-Za-z_]\w*)\s*=\s*([A-Za-z_]\w*)\s*(?:\.|->)\s*(?:c|r)?begin\s*\(/g;
      while ((m = bind.exec(ctx.masked)) !== null) {
        const it = m[1];
        const container = m[2];
        const from = m.index + m[0].length;
        const window = ctx.masked.slice(from, from + 800);
        const mut = new RegExp(`\\b${container}\\s*(?:\\.|->)\\s*(?:push_back|emplace_back|emplace|insert|erase|reserve|resize|shrink_to_fit|clear|assign)\\s*\\(`).exec(window);
        if (!mut) continue;
        // it = v.erase(it) 把新迭代器直接赋回，是正确写法
        if (new RegExp(`(?:^|[;{}])\\s*${it}\\s*=\\s*$`).test(window.slice(0, mut.index).replace(/[ \t]+$/, ''))) continue;
        const tail = window.slice(mut.index + mut[0].length);
        const use = new RegExp(`(?:\\*\\s*${it}\\b|\\b${it}\\s*(?:->|\\[)|\\+\\+\\s*${it}\\b|\\b${it}\\s*\\+\\+|-\\-\\s*${it}\\b)`).exec(tail);
        if (!use) continue;
        // it = v.erase(it) / it = v.begin() 是正确写法
        const reassign = new RegExp(`\\b${it}\\s*=`).exec(tail);
        if (reassign && reassign.index < use.index) continue;
        push(at(ctx, from + mut.index + mut[0].length + use.index, `${it} 在 ${container} 扩容或删除元素后继续使用`));
      }

      const rangeFor = /\bfor\s*\(\s*(?:const\s+)?auto\s*(?:&|&&|\*)?\s*([A-Za-z_]\w*)\s*:\s*([A-Za-z_]\w*)\s*\)\s*\{/g;
      while ((m = rangeFor.exec(ctx.masked)) !== null) {
        const container = m[2];
        const body = braceBody(ctx.masked, m.index + m[0].length - 1);
        if (!body) continue;
        const mut = new RegExp(`\\b${container}\\s*\\.\\s*(?:push_back|emplace_back|insert|erase|pop_back|push_front|clear|reserve|resize)\\s*\\(`).exec(body.text);
        if (mut) push(at(ctx, body.start + mut.index, `在遍历 ${container} 时修改容器，正在使用的迭代器/引用失效`));
      }

      // for (auto it = v.begin(); it != v.end(); ++it) { v.erase(it); }
      // 头部的 ++it 在源码里出现在 erase 之前，执行顺序却在后面，所以单独判一次。
      const headerLoop = /\bfor\s*\(([^;]*;[^;]*;([^)]*)\))\s*\{/g;
      while ((m = headerLoop.exec(ctx.masked)) !== null) {
        const step = m[2] || '';
        const inc = /(?:\+\+\s*([A-Za-z_]\w*)|([A-Za-z_]\w*)\s*\+\+)/.exec(step);
        if (!inc) continue;
        const it = inc[1] || inc[2];
        const init = new RegExp(`\\b${it}\\s*=\\s*([A-Za-z_]\\w*)\\s*(?:\\.|->)\\s*(?:c|r)?begin\\s*\\(`).exec(m[1]);
        if (!init) continue;
        const container = init[1];
        const body = braceBody(ctx.masked, m.index + m[0].length - 1);
        if (!body) continue;
        const mut = new RegExp(`\\b${container}\\s*\\.\\s*(?:erase|insert|push_back|emplace_back|pop_back|clear|resize|reserve)\\s*\\(`).exec(body.text);
        if (!mut) continue;
        push(at(ctx, body.start + mut.index, `${it} 在 ${container} 被修改后仍由循环头部 ++，失效迭代器继续使用`));
      }
      return out;
    },
  },
  {
    id: 'cpp-object-slicing',
    listNo: 'CPP-4',
    lang: 'cpp',
    tier: 'heuristic',
    severity: 'warning',
    title: '对象切片：派生类对象按值赋给基类，派生部分被切掉，之后调用的是基类实现',
    fix: '用基类指针或引用（`Base&` / `Base*` / `std::unique_ptr<Base>`）持有派生对象；容器存 `std::unique_ptr<Base>` 而不是 `Base`。',
    ref: 'reference/cpp.md#cpp4',
    detect(ctx) {
      const pairs = [];
      for (const m of ctx.masked.matchAll(/\b(?:class|struct)\s+([A-Za-z_]\w*)[^;{}]*:\s*([^{;]+)\{/g)) {
        const derived = m[1];
        for (const part of m[2].split(',')) {
          const base = /([A-Za-z_]\w*)\s*(?:<[^>]*>)?\s*$/.exec(part.trim());
          if (base && base[1] !== derived) pairs.push({ derived, base: base[1] });
        }
      }
      if (!pairs.length) return [];

      const { out, push } = collector();
      for (const { derived, base } of pairs) {
        const vars = new Set();
        const ptrs = new Set();
        for (const m of ctx.masked.matchAll(new RegExp(`\\b${derived}\\s*\\*+\\s*(?:const\\s+)?([A-Za-z_]\\w*)\\s*[=;,(]`, 'g'))) ptrs.add(m[1]);
        for (const m of ctx.masked.matchAll(new RegExp(`\\b${derived}\\s+(?:const\\s+)?([A-Za-z_]\\w*)\\s*[=;({,)]`, 'g'))) vars.add(m[1]);

        for (const v of vars) {
          for (const h of hits(ctx, new RegExp(`\\b${base}\\s+(?:const\\s+)?([A-Za-z_]\\w*)\\s*=\\s*${v}\\s*;`))) {
            push({ line: h.line, col: h.col, snippet: `${derived} 赋给 ${base} 按值变量 ${h.match[1]}，派生部分被切掉 :: ${h.snippet}` });
          }
          for (const m of ctx.masked.matchAll(new RegExp(`\\bvector\\s*<\\s*(?:[A-Za-z_][\\w:]*\\s*::\\s*)?${base}\\s*>\\s*([A-Za-z_]\\w*)`, 'g'))) {
            for (const h of hits(ctx, new RegExp(`\\b${m[1]}\\s*\\.\\s*(?:push_back|emplace_back)\\s*\\(\\s*(?:\\*\\s*)?${v}\\s*\\)`))) {
              push({ line: h.line, col: h.col, snippet: `${derived} 放进 vector<${base}>，派生部分被切掉 :: ${h.snippet}` });
            }
          }
        }
        for (const p of ptrs) {
          for (const h of hits(ctx, new RegExp(`\\b${base}\\s+(?:const\\s+)?([A-Za-z_]\\w*)\\s*=\\s*\\*\\s*${p}\\s*;`))) {
            push({ line: h.line, col: h.col, snippet: `${derived} 解引用后赋给 ${base} 按值变量 ${h.match[1]}，派生部分被切掉 :: ${h.snippet}` });
          }
        }
        for (const h of hits(ctx, new RegExp(`\\b${base}\\s+(?:const\\s+)?([A-Za-z_]\\w*)\\s*=\\s*${derived}\\s*(?:\\{|\\(|::)`))) {
          push({ line: h.line, col: h.col, snippet: `用 ${derived} 临时对象初始化 ${base} 变量 ${h.match[1]}，派生部分被切掉 :: ${h.snippet}` });
        }

        // 按值传参是最常见的切片形态：`void take(Base b); take(d);`
        // 只看第一个参数，多参数签名交给人工；tier 本来就是 heuristic。
        const baseFirstParam = new Set();
        for (const s of ctx.masked.matchAll(/\b([A-Za-z_]\w*)\s*\(\s*(?:const\s+)?([A-Za-z_]\w*)\s+(?:const\s+)?[A-Za-z_]\w*\s*(?:,[^;{}]*)?\)\s*[;{]/g)) {
          if (s[2] === base) baseFirstParam.add(s[1]);
        }
        for (const fn of baseFirstParam) {
          for (const v of vars) {
            for (const h of hits(ctx, new RegExp(`\\b${fn}\\s*\\(\\s*${v}\\s*[,)]`))) {
              push({ line: h.line, col: h.col, snippet: `${derived} ${v} 作为按值参数传给 ${fn}(${base})，派生部分被切掉 :: ${h.snippet}` });
            }
          }
        }
      }
      return out;
    },
  },
  {
    id: 'cpp-virtual-call-in-ctor',
    listNo: 'CPP-5',
    lang: 'cpp',
    tier: 'heuristic',
    severity: 'error',
    title: '构造函数/析构函数中调用虚函数：不发生动态绑定，调用的是当前类那一版，派生类的重写不会被调用',
    fix: '把需要多态的初始化拆成显式的 `init()` 并在对象构造完成后调用；或用工厂函数 + 两段式构造。',
    ref: 'reference/cpp.md#cpp5',
    detect(ctx) {
      const virtuals = new Set();
      for (const m of ctx.masked.matchAll(/\bvirtual\s+[^;{}()]*?\b([A-Za-z_]\w*)\s*\(/g)) virtuals.add(m[1]);
      if (!virtuals.size) return [];

      const { out, push } = collector();
      for (const c of ctx.masked.matchAll(/\b(?:class|struct)\s+([A-Za-z_]\w*)\s*(?:final\s*)?(?:<[^;{}]*>)?\s*(?::[^{;]+)?\{/g)) {
        const cls = c[1];
        const own = braceBody(ctx.masked, c.index + c[0].length - 1);
        if (!own) continue;

        const bodies = [];
        const inline = new RegExp(`(?:^|[;{}:])\\s*(?:explicit\\s+)?(?:inline\\s+)?(~?${cls})\\s*\\([^;{}]*\\)\\s*(?::[^{;]*)?\\{`, 'g');
        let im;
        while ((im = inline.exec(own.text)) !== null) {
          const b = braceBody(own.text, im.index + im[0].length - 1);
          if (b) bodies.push({ what: im[1], start: own.start + b.start, text: b.text });
        }
        const outer = new RegExp(`\\b${cls}\\s*(?:<[^;{}]*>)?\\s*::\\s*(~?${cls})\\s*\\([^;{}]*\\)\\s*(?::[^{;]*)?\\{`, 'g');
        let om;
        while ((om = outer.exec(ctx.masked)) !== null) {
          const b = braceBody(ctx.masked, om.index + om[0].length - 1);
          if (b) bodies.push({ what: om[1], start: b.start, text: b.text });
        }

        for (const bd of bodies) {
          for (const v of virtuals) {
            // 只算无限定的调用：`other->v()` 仍然是动态绑定，不是本条
            const call = new RegExp(`(?<![\\w.>:])${v}\\s*\\(`, 'g');
            let vm;
            while ((vm = call.exec(bd.text)) !== null) {
              if (vm[0] === '') {
                call.lastIndex++;
                continue;
              }
              push(at(ctx, bd.start + vm.index, `${cls}::${bd.what} 中调用虚函数 ${v}，此时对象还没有派生类部分`));
            }
          }
        }
      }
      return out;
    },
  },
  {
    id: 'cpp-dangling-reference-return',
    listNo: 'CPP-6',
    lang: 'cpp',
    tier: 'heuristic',
    severity: 'error',
    title: '返回局部变量的引用或指向临时对象的引用：调用方拿到的是已经销毁的对象',
    fix: '按值返回（依赖 RVO/移动语义），或返回指向调用方提供/堆上对象的指针；`const T&` 只能绑定到生命周期够长的对象。',
    ref: 'reference/cpp.md#cpp6',
    detect(ctx) {
      const { out, push } = collector();
      const fn = /([A-Za-z_][\w:<>,\s]*?&\s*)([A-Za-z_]\w*)\s*\(([^;{}]*)\)\s*(?:const\s*)?(?:noexcept\s*)?\{/g;
      let m;
      while ((m = fn.exec(ctx.masked)) !== null) {
        if (/&&\s*$/.test(m[1])) continue; // 返回右值引用是另一类问题
        const open = m.index + m[0].length - 1;
        const body = braceBody(ctx.masked, open);
        if (!body) continue;

        // 按值参数被返回引用同样悬空；引用/指针参数不报
        const byValue = new Set();
        for (const part of m[3].split(',')) {
          const p = part.trim();
          if (!p) continue;
          const name = /([A-Za-z_]\w*)\s*$/.exec(p);
          if (!name) continue;
          if (/[&*]/.test(p.replace(/<[^>]*>/g, ''))) continue;
          byValue.add(name[1]);
        }

        const locals = new Map();
        // `return x;` / `if (x)` 不是声明，先排除关键字，再让 static 声明优先
        for (const d of body.text.matchAll(/(?:^|[;{}])\s*(?:(static|constexpr|thread_local)\s+)?(?:const\s+)?(?!return\b|if\b|for\b|while\b|switch\b|else\b|case\b|delete\b|throw\b|using\b|typedef\b|co_return\b)[A-Za-z_][\w:<>,]*\s+([A-Za-z_]\w*)\s*[=;\[({]/g)) {
          if (locals.get(d[2]) !== true) locals.set(d[2], Boolean(d[1]));
        }

        for (const r of body.text.matchAll(/\breturn\s+([^;]{1,160});/g)) {
          let expr = r[1].trim();
          if (/^(?:static|this)\b/.test(expr)) continue;
          if (/^\*\s*this\b/.test(expr)) continue;
          const moved = /^std::\s*move\s*\(\s*([A-Za-z_]\w*)\s*\)$/.exec(expr);
          if (moved) expr = moved[1];

          let note = null;
          if (/^\(?\s*[A-Za-z_][\w:]*\s*(?:\{|\(|::)/.test(expr)) {
            note = '返回了临时对象的引用';
          } else {
            const lead = /^\(?\s*(?:\*\s*)?([A-Za-z_]\w*)/.exec(expr);
            if (lead) {
              const name = lead[1];
              if (locals.has(name) && !locals.get(name)) note = `返回局部变量 ${name} 的引用`;
              else if (byValue.has(name)) note = `返回按值参数 ${name} 的引用`;
            }
          }
          if (!note) continue;
          push(at(ctx, body.start + r.index, note));
        }
      }
      return out;
    },
  },
  {
    id: 'cpp-signed-overflow-ub',
    listNo: 'CPP-7',
    lang: 'cpp',
    tier: 'manual',
    severity: 'error',
    title: '有符号整数溢出是未定义行为，编译器可以优化掉你的检查',
    fix: '用 `__builtin_add_overflow` / `__builtin_mul_overflow`、无符号运算或更宽的类型做检查，不要依赖 `if (a + b < a)`。',
    ref: 'reference/cpp.md#cpp7',
  },
];
