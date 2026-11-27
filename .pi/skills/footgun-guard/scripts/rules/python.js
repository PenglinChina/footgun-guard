import { hits, matches } from '../engine/context.js';

// GuardList · Python 7 条。
//
// for / class / def 的块体统一用缩进扫描代替语法分析：Python 的块边界就是
// 缩进，这比括号扫描可靠。只认“头部以冒号结尾”的形态，跨行头部直接跳过，
// 宁可漏报也不猜错块的范围。

function indentOf(line) {
  return /^[ \t]*/.exec(line)[0].length;
}

// 返回块内行下标：从 header 的下一行起，缩进更深（空行算块内）。
function blockIndexes(lines, header) {
  const base = indentOf(lines[header]);
  const out = [];
  for (let i = header + 1; i < lines.length; i++) {
    if (/^\s*$/.test(lines[i])) {
      out.push(i);
      continue;
    }
    if (indentOf(lines[i]) <= base) break;
    out.push(i);
  }
  return out;
}

function closeParen(text, open) {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === '(') depth++;
    else if (text[i] === ')') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return text.length - 1;
}

// 按顶层分隔符切分，忽略 () [] {} 里的分隔符。
function splitTop(text, sep) {
  const out = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') depth--;
    else if (c === sep && depth === 0) {
      out.push(text.slice(start, i));
      start = i + 1;
    }
  }
  out.push(text.slice(start));
  return out;
}

// lambda 的参数与体由一个顶层冒号分开。
function topLevelColon(text) {
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') depth--;
    else if (c === ':' && depth === 0) return i;
  }
  return -1;
}

// 包住 lambda 的那个调用的名字与左括号位置，用来判断它是不是当场就被消费掉。
function callOwner(text, at) {
  let depth = 0;
  for (let i = at - 1; i >= 0; i--) {
    const c = text[i];
    if (c === ')') depth++;
    else if (c === '(') {
      if (depth > 0) {
        depth--;
        continue;
      }
      const m = /([A-Za-z_]\w*)[ \t]*$/.exec(text.slice(0, i));
      return { open: i, name: m ? m[1] : null };
    }
  }
  return null;
}

// 这些调用拿到 lambda 就当场用掉，不会把函数留到下一次迭代。
const CONSUMERS = new Set(['sorted', 'sort', 'map', 'filter', 'reduce', 'min', 'max', 'any', 'all', 'sum', 'groupby', 'takewhile', 'dropwhile', 'next']);

function parseParams(text) {
  const out = [];
  for (const piece of splitTop(text, ',')) {
    const t = piece.trim();
    if (!t || t === '/' || t === '*') continue;
    const eq = t.indexOf('=');
    const head = (eq === -1 ? t : t.slice(0, eq)).trim();
    const def = eq === -1 ? null : t.slice(eq + 1).trim();
    const m = /^\*{0,2}\s*([A-Za-z_]\w*)/.exec(head);
    if (m) out.push({ name: m[1], def });
  }
  return out;
}

// 解释器在函数定义时只求值一次，所以这里只认可变对象字面量/构造器。
function isMutableValue(v) {
  if (v == null) return false;
  const t = v.trim();
  return /^\[/.test(t) || /^\{/.test(t) || /^(?:set|list|dict|defaultdict)\s*\(/.test(t);
}

// 把 for ... in <expr> 的 expr 归一成“被遍历的那个名字”。
// 返回 null 表示它已经是副本/派生视图，或形状不认识。
function iterationInfo(raw) {
  let e = raw.trim().replace(/\s*\.\s*/g, '.');
  if (!e) return null;
  if (/\[[^\]]*:[^\]]*\]$/.test(e)) return null; // a[:] / a[i:j] 本身已是副本
  if (/\.copy\s*\(\s*\)$/.test(e)) return null;
  if (/^(?:list|dict|tuple|set|frozenset|sorted|reversed|enumerate|zip|map|filter)\s*\(/.test(e)) return null;
  let view = false;
  const v = /^(.*?)\.(?:keys|values|items)\s*\(\s*\)$/.exec(e);
  if (v) {
    e = v[1];
    view = true;
  }
  if (!/^[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*$/.test(e)) return null;
  return { base: e.split('.').pop(), full: e, view };
}

function escapeRe(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// 把 a.b 变成 a\s*\.\s*b，并保证前面不是 . 或标识符字符：
// 这样 `item.items.clear()` 不会被当成在改被遍历的 `items`。
function pathPattern(path) {
  const body = path.split('.').map(escapeRe).join('\\s*\\.\\s*');
  return `(?<![\\w.])${body}`;
}

export const rules = [
  {
    id: 'python-mutable-default',
    listNo: 'PY-1',
    lang: 'python',
    tier: 'mechanical',
    severity: 'error',
    title: '可变默认参数在函数定义时只求值一次，所有调用共享同一个 list/dict/set',
    fix: '默认值写 None，函数体里 `if x is None: x = []`；确实要默认值时用不可变值（None、()、frozenset）。',
    ref: 'reference/python.md#python1',
    detect(ctx) {
      const out = [];
      for (const header of matches(ctx, /\bdef\s+[A-Za-z_]\w*\s*\(/g)) {
        const open = header.match.index + header.match[0].length - 1;
        const params = parseParams(ctx.masked.slice(open + 1, closeParen(ctx.masked, open)));
        const bad = params.find((p) => isMutableValue(p.def));
        if (!bad) continue;
        out.push({
          line: header.line,
          col: 1,
          snippet: `${bad.name} 的默认值在定义时创建一次 :: ${(ctx.lines[header.line - 1] || '').trim().slice(0, 160)}`,
        });
      }
      return out;
    },
  },
  {
    id: 'python-late-binding-closure',
    listNo: 'PY-2',
    lang: 'python',
    tier: 'heuristic',
    severity: 'warning',
    title: '闭包晚绑定：循环里创建的函数捕获的是变量本身，调用时都看到最后一次的值',
    fix: '用默认参数把当前值固定下来：`lambda i=i: i`，或 `functools.partial(fn, i)`；内层 def 同理 `def f(i=i): ...`。',
    ref: 'reference/python.md#python2',
    detect(ctx) {
      const L = ctx.maskedLines;
      const out = [];
      for (let i = 0; i < L.length; i++) {
        const hm = /^([ \t]*)(?:async[ \t]+)?(for|while)\b(.*)$/.exec(L[i]);
        if (!hm) continue;
        if (!/:[ \t]*$/.test(L[i])) continue;
        const colon = L[i].lastIndexOf(':');
        const inline = L[i].slice(colon + 1).trim();
        const body = blockIndexes(L, i);
        if (!body.length && !inline) continue;

        let vars = [];
        if (hm[2] === 'for') {
          const at = /\bin\b/.exec(hm[3]);
          if (!at) continue;
          vars = splitTop(hm[3].slice(0, at.index), ',')
            .map((p) => /([A-Za-z_]\w*)[ \t]*$/.exec(p.replace(/[()*]/g, ' ')))
            .filter(Boolean)
            .map((x) => x[1])
            .filter((v) => v !== '_');
        } else {
          const seenVars = new Set();
          for (const k of body) {
            for (const a of L[k].matchAll(/(?<![\w.])([A-Za-z_]\w*)[ \t]*(?:\+=|-=|\*=|\/=|\/\/=|\*\*=|=(?!=))/g)) {
              if (a[1] !== '_') seenVars.add(a[1]);
            }
          }
          vars = [...seenVars];
        }
        if (!vars.length) continue;

        const seenLines = new Set();
        const emit = (lineNo) => {
          if (seenLines.has(lineNo)) return;
          seenLines.add(lineNo);
          out.push({ line: lineNo, col: 1, snippet: (ctx.lines[lineNo - 1] || '').trim().slice(0, 200) });
        };
        const captures = (paramsText, bodyText) => {
          const names = new Set(parseParams(paramsText).map((p) => p.name));
          for (const v of vars) {
            if (names.has(v)) continue; // 参数把循环变量遮蔽掉，是修复写法
            if (new RegExp(`\\b${v}\\b`).test(bodyText)) return true;
          }
          return false;
        };
        const scan = (k, text) => {
          for (const lm of text.matchAll(/\blambda\b/g)) {
            // (lambda: i)() 是立即调用，当次迭代就取值，不算晚绑定
            const lead = text.slice(0, lm.index).replace(/[ \t]+$/, '');
            if (lead.endsWith('(')) {
              const close = closeParen(text, lead.length - 1);
              if (/^[ \t]*\(/.test(text.slice(close + 1))) continue;
            }
            const owner = callOwner(text, lm.index);
            if (owner) {
              if (CONSUMERS.has(owner.name)) continue; // sorted(key=lambda ...) 之类当场消费
              if (/key[ \t]*=[ \t]*$/.test(text.slice(owner.open + 1, lm.index))) continue;
            }
            const after = text.slice(lm.index + 6);
            const c = topLevelColon(after);
            if (c === -1) continue;
            if (captures(after.slice(0, c), after.slice(c + 1))) {
              emit(k + 1);
              return true;
            }
          }
          if (/^[ \t]*def\s+[A-Za-z_]\w*[ \t]*\(/.test(text)) {
            const open = text.indexOf('(');
            const close = closeParen(text, open);
            const tail = text.slice(close + 1).trim();
            const cut = tail.indexOf(':');
            const inlineBody = cut === -1 ? '' : tail.slice(cut + 1);
            const inner = blockIndexes(L, k).map((x) => L[x]).join('\n');
            if (captures(text.slice(open + 1, close), inlineBody + '\n' + inner)) {
              emit(k + 1);
              return true;
            }
          }
          return false;
        };

        for (const k of body) if (scan(k, L[k])) break;
        if (!seenLines.size && inline) {
          for (const lm of inline.matchAll(/\blambda\b/g)) {
            const after = inline.slice(lm.index + 6);
            const c = topLevelColon(after);
            if (c === -1) continue;
            if (captures(after.slice(0, c), after.slice(c + 1))) {
              emit(i + 1);
              break;
            }
          }
        }
      }
      return out;
    },
  },
  {
    id: 'python-is-literal-compare',
    listNo: 'PY-3',
    lang: 'python',
    tier: 'mechanical',
    severity: 'warning',
    title: '`is` 比较的是对象身份，与字符串/数字字面量比较的结果依赖实现细节，随时可能变',
    fix: '值比较用 `==` / `!=`；只有 None、True、False 才用 `is`。',
    ref: 'reference/python.md#python3',
    detect(ctx) {
      const out = [];
      for (let i = 0; i < ctx.maskedLines.length; i++) {
        const line = ctx.maskedLines[i];
        const raw = ctx.lines[i] || '';
        const re = /\bis\b/g;
        let m;
        while ((m = re.exec(line)) !== null) {
          let j = m.index + m[0].length;
          const notm = /^[ \t]+not\b/.exec(line.slice(j));
          if (notm) j += notm[0].length;
          const restMasked = line.slice(j).replace(/^[ \t]+/, '');
          const restRaw = raw.slice(j).replace(/^[ \t]+/, '');
          // 字符串内容在 masked 里已被空格替换，只能回到原文确认这个位置是引号。
          const quoted = /^(?:[rRbBuUfF]{0,2})["']/.test(restRaw);
          const numeric = /^-?(?:\d|\.\d)/.test(restMasked);
          if (!quoted && !numeric) continue;
          out.push({
            line: i + 1,
            col: m.index + 1,
            snippet: (ctx.lines[i] || '').trim().slice(0, 200),
          });
        }
      }
      return out;
    },
  },
  {
    id: 'python-mutate-list-while-iterating',
    listNo: 'PY-4',
    lang: 'python',
    tier: 'heuristic',
    severity: 'error',
    title: '遍历列表的同时增删元素，会跳过元素或抛出 IndexError / RuntimeError',
    fix: '遍历副本（`for x in items[:]`）或在循环后统一过滤/重建列表（`items = [x for x in items if ...]`）。',
    ref: 'reference/python.md#python4',
    detect(ctx) {
      const L = ctx.maskedLines;
      const out = [];
      for (let i = 0; i < L.length; i++) {
        const hm = /^([ \t]*)(?:async[ \t]+)?for\b(.*)$/.exec(L[i]);
        if (!hm || !/:[ \t]*$/.test(L[i])) continue;
        const head = L[i].slice(0, L[i].lastIndexOf(':'));
        const at = /\bin\b/.exec(head);
        if (!at) continue;
        const info = iterationInfo(head.slice(at.index + 2));
        if (!info || info.view) continue; // dict 视图交给 Python5
        const mutRe = new RegExp(`${pathPattern(info.full)}\\s*\\.\\s*(?:remove|pop|append|insert|clear)\\s*\\(`);
        const texts = blockIndexes(L, i).map((k) => L[k]);
        const inline = L[i].slice(L[i].lastIndexOf(':') + 1);
        if (inline.trim()) texts.push(inline);
        if (!texts.some((t) => mutRe.test(t))) continue;
        out.push({ line: i + 1, col: 1, snippet: (ctx.lines[i] || '').trim().slice(0, 200) });
      }
      return out;
    },
  },
  {
    id: 'python-mutate-dict-while-iterating',
    listNo: 'PY-5',
    lang: 'python',
    tier: 'heuristic',
    severity: 'error',
    title: '迭代 dict 的同时增删键，Python 3 会抛 "dictionary changed size during iteration"',
    fix: '遍历 `list(d)` / `d.copy()` 再改，或先把要改的键收集起来，循环结束后统一修改。',
    ref: 'reference/python.md#python5',
    detect(ctx) {
      const L = ctx.maskedLines;
      const out = [];
      for (let i = 0; i < L.length; i++) {
        const hm = /^([ \t]*)(?:async[ \t]+)?for\b(.*)$/.exec(L[i]);
        if (!hm || !/:[ \t]*$/.test(L[i])) continue;
        const head = L[i].slice(0, L[i].lastIndexOf(':'));
        const at = /\bin\b/.exec(head);
        if (!at) continue;
        const info = iterationInfo(head.slice(at.index + 2));
        if (!info) continue;
        const subject = pathPattern(info.full);
        const mutRe = new RegExp(
          `${subject}\\s*\\[[^\\]\\n]*\\]\\s*(?:[-+*/%&|^]?=)(?!=)|\\bdel\\s+${subject}\\s*\\[|${subject}\\s*\\.\\s*(?:pop|popitem|clear|update)\\s*\\(`
        );
        const texts = blockIndexes(L, i).map((k) => L[k]);
        const inline = L[i].slice(L[i].lastIndexOf(':') + 1);
        if (inline.trim()) texts.push(inline);
        if (!texts.some((t) => mutRe.test(t))) continue;
        out.push({ line: i + 1, col: 1, snippet: (ctx.lines[i] || '').trim().slice(0, 200) });
      }
      return out;
    },
  },
  {
    id: 'python-mutable-class-attr',
    listNo: 'PY-6',
    lang: 'python',
    tier: 'heuristic',
    severity: 'warning',
    title: '类体里直接赋的可变属性是类属性，所有实例共享同一份 list/dict/set',
    fix: '在 `__init__` 里赋 `self.x = []`；确实要共享时写明是类级缓存，并考虑线程安全。',
    ref: 'reference/python.md#python6',
    detect(ctx) {
      const L = ctx.maskedLines;
      const out = [];
      for (let i = 0; i < L.length; i++) {
        if (!/^[ \t]*class\s+[A-Za-z_]\w*\s*(?:\([^)]*\))?\s*:/.test(L[i])) continue;
        const body = blockIndexes(L, i);
        let childIndent = Infinity;
        for (const k of body) {
          if (!/^\s*$/.test(L[k])) childIndent = Math.min(childIndent, indentOf(L[k]));
        }
        if (!isFinite(childIndent)) continue;
        for (const k of body) {
          if (indentOf(L[k]) !== childIndent) continue; // 只要类的直接子行，方法体内的不算
          const am = /^([ \t]*)([A-Za-z_]\w*)\s*(?::[^=\n]+)?=\s*(.+)$/.exec(L[k]);
          if (!am || /^__/.test(am[2])) continue;
          if (!isMutableValue(am[3])) continue;
          out.push({ line: k + 1, col: 1, snippet: (ctx.lines[k] || '').trim().slice(0, 200) });
        }
      }
      return out;
    },
  },
  {
    id: 'python-float-equality',
    listNo: 'PY-7',
    lang: 'python',
    tier: 'heuristic',
    severity: 'warning',
    title: '浮点字面量用 == / != 比较不可靠（0.1 + 0.2 != 0.3），二进制表示决定了结果',
    fix: '用 `math.isclose(a, b)` / `pytest.approx`，或改用 Decimal/整数（分、毫秒）做精确比较。',
    ref: 'reference/python.md#python7',
    detect(ctx) {
      const FLOAT = String.raw`[+-]?(?:(?:\d+\.\d*|\.\d+)(?:[eE][+-]?\d+)?|\d+[eE][+-]?\d+)`;
      const re = new RegExp(String.raw`(?:${FLOAT}\s*(?:==|!=)|(?:==|!=)\s*${FLOAT})`);
      return hits(ctx, re);
    },
  },
];
