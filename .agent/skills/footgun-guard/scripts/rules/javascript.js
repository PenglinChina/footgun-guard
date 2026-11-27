import { hits } from '../engine/context.js';

// GuardList · JavaScript/TypeScript 8 条。
//
// 需要块范围的地方（循环体、方法体、if 体）用大括号配平来定界；masked 里
// 字符串与注释已经是空格，只剩下代码里的括号。

function closeOf(text, open, oc, cc) {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === oc) depth++;
    else if (text[i] === cc) {
      depth--;
      if (depth === 0) return i;
    }
  }
  return text.length - 1;
}

function skipWs(text, i) {
  while (i < text.length && /\s/.test(text[i])) i++;
  return i;
}

// 顶层逗号切分（忽略 () [] {} 内的逗号）。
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

function escapeRe(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// 偏移 -> 行号的二分查找，避免每条命中都从文件头数换行。
function lineIndex(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') starts.push(i + 1);
  return (offset) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
}

// 参数里定义了哪些名字（含解构）；用来判断闭包是否只是遮蔽了循环变量。
function paramNames(text) {
  const names = new Set();
  for (const piece of splitTop(text, ',')) {
    const t = piece.trim();
    if (!t) continue;
    const eq = t.indexOf('=');
    const head = (eq === -1 ? t : t.slice(0, eq)).trim().replace(/^\.{3}/, '');
    if (/^[[{]/.test(head)) {
      for (const w of head.matchAll(/[A-Za-z_$][\w$]*/g)) names.add(w[0]);
      continue;
    }
    const m = /^([A-Za-z_$][\w$]*)/.exec(head);
    if (m) names.add(m[1]);
  }
  return names;
}

// 收集一段代码里的 function 表达式/声明和箭头函数（参数 + 体文本）。
function closuresIn(text) {
  const out = [];
  const fnRe = /\bfunction\b\s*[A-Za-z_$]*\s*\(/g;
  let m;
  while ((m = fnRe.exec(text)) !== null) {
    const po = m.index + m[0].length - 1;
    const pc = closeOf(text, po, '(', ')');
    const params = text.slice(po + 1, pc);
    const bs = skipWs(text, pc + 1);
    if (text[bs] !== '{') continue;
    const be = closeOf(text, bs, '{', '}');
    out.push({ start: m.index, params, body: text.slice(bs, be + 1), bodyStart: bs, end: be });
  }
  const arrowRe = /=>/g;
  while ((m = arrowRe.exec(text)) !== null) {
    let i = m.index - 1;
    while (i >= 0 && /\s/.test(text[i])) i--;
    let params = '';
    let paramsStart = m.index;
    if (text[i] === ')') {
      let depth = 0;
      let j = i;
      for (; j >= 0; j--) {
        if (text[j] === ')') depth++;
        else if (text[j] === '(') {
          depth--;
          if (depth === 0) break;
        }
      }
      params = text.slice(j + 1, i);
      paramsStart = j;
    } else {
      const im = /([A-Za-z_$][\w$]*)$/.exec(text.slice(0, i + 1));
      if (!im) continue;
      params = im[1];
      paramsStart = i - im[1].length + 1;
    }
    const bs = skipWs(text, m.index + 2);
    let body;
    let end;
    if (text[bs] === '{') {
      end = closeOf(text, bs, '{', '}');
      body = text.slice(bs, end + 1);
    } else {
      let j = bs;
      let depth = 0;
      while (j < text.length) {
        const c = text[j];
        if (c === '(' || c === '[' || c === '{') depth++;
        else if (c === ')' || c === ']' || c === '}') {
          if (depth === 0) break;
          depth--;
        } else if (depth === 0 && (c === ';' || c === '\n')) break;
        j++;
      }
      body = text.slice(bs, j);
      end = j;
    }
    out.push({ start: paramsStart, params, body, bodyStart: bs, end });
  }
  return out;
}

// 闭包后面紧跟调用括号就是 IIFE：当次迭代就执行，不构成晚绑定。
function immediatelyInvoked(text, end) {
  const after = text.slice(end + 1);
  return /^\s*\(/.test(after) || /^\s*\)\s*\(/.test(after);
}

const JS_KEYWORDS = new Set([
  'if', 'for', 'while', 'switch', 'catch', 'function', 'return', 'do', 'else', 'try',
  'finally', 'with', 'case', 'default', 'typeof', 'new', 'throw', 'delete', 'void',
  'in', 'of', 'instanceof', 'class', 'extends', 'import', 'export', 'const', 'let',
  'var', 'async', 'await', 'yield', 'super',
]);

// 找“方法体里用了 this”的方法名：对象字面量简写、class 方法、`name: function`。
function methodsUsingThis(text) {
  const names = new Set();
  const add = (name, brace) => {
    const end = closeOf(text, brace, '{', '}');
    if (/\bthis\b/.test(text.slice(brace, end + 1))) names.add(name);
  };
  const re = /(?:^|[;{}\n,])\s*(?:async\s+)?(?:static\s+)?(?:get\s+|set\s+)?([A-Za-z_$][\w$]*)\s*\(([^()]*)\)\s*\{/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    if (JS_KEYWORDS.has(m[1])) continue;
    add(m[1], m.index + m[0].length - 1);
  }
  const re2 = /([A-Za-z_$][\w$]*)\s*:\s*(?:async\s+)?function\b[^(]*\(([^()]*)\)\s*\{/g;
  while ((m = re2.exec(text)) !== null) add(m[1], m.index + m[0].length - 1);
  return names;
}

// 所有 if 的条件区间与块终点，供 JS4 判断属性访问是否在同一个 if 里。
function ifBlocks(text) {
  const ranges = [];
  const re = /\b(?:if|while)\s*\(/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    const po = m.index + m[0].length - 1;
    const pc = closeOf(text, po, '(', ')');
    const bs = skipWs(text, pc + 1);
    let blockEnd;
    if (text[bs] === '{') blockEnd = closeOf(text, bs, '{', '}');
    else {
      const semi = text.indexOf(';', bs);
      blockEnd = semi === -1 ? text.length : semi;
    }
    ranges.push({ from: m.index, to: blockEnd, condStart: po + 1, condEnd: pc });
  }
  return ranges;
}

export const rules = [
  {
    id: 'js-var-loop-closure',
    listNo: 'JS-1',
    lang: 'javascript',
    tier: 'mechanical',
    severity: 'error',
    title: '`var` 是函数作用域：循环里创建的回调共用同一个变量，调用时看到的是最终值',
    fix: '把 `var` 换成 `let`/`const`（每次迭代一个绑定）；确实要 var 时用 IIFE 或 `.forEach` 传参固定当前值。',
    ref: 'reference/javascript.md#js1',
    detect(ctx) {
      const text = ctx.masked;
      const lineOf = lineIndex(text);
      const out = [];
      const seen = new Set();
      const loopRe = /\bfor\s*\(/g;
      let m;
      while ((m = loopRe.exec(text)) !== null) {
        const po = m.index + m[0].length - 1;
        const pc = closeOf(text, po, '(', ')');
        if (pc <= po) {
          loopRe.lastIndex = po + 1;
          continue;
        }
        const head = text.slice(po + 1, pc);
        let bs = skipWs(text, pc + 1);
        let be;
        if (text[bs] === '{') {
          be = closeOf(text, bs, '{', '}');
        } else {
          let j = bs;
          let depth = 0;
          while (j < text.length) {
            const c = text[j];
            if (c === '(' || c === '[' || c === '{') depth++;
            else if (c === ')' || c === ']' || c === '}') {
              depth--;
              if (depth < 0) break;
            } else if (c === ';' && depth === 0) break;
            j++;
          }
          be = j;
        }
        if (be <= bs) {
          loopRe.lastIndex = Math.max(loopRe.lastIndex, be + 1);
          continue;
        }
        const body = text.slice(bs, be + 1);
        const vars = new Map();
        for (const vm of head.matchAll(/\bvar\s+([A-Za-z_$][\w$]*)/g)) vars.set(vm[1], m.index);
        for (const vm of body.matchAll(/\bvar\s+([A-Za-z_$][\w$]*)/g)) vars.set(vm[1], bs + vm.index);
        if (!vars.size) {
          loopRe.lastIndex = Math.max(loopRe.lastIndex, be + 1);
          continue;
        }
        const closures = closuresIn(body);
        const ownBody = (c) => {
          let own = c.body;
          for (const o of closures) {
            if (o === c || o.start < c.bodyStart || o.end > c.end) continue;
            const rel = o.start - c.bodyStart;
            const len = o.end - o.start + 1;
            own = own.slice(0, rel) + ' '.repeat(len) + own.slice(rel + len);
          }
          return own;
        };
        for (const [name, at] of vars) {
          const captured = closures.some((c) => {
            if (immediatelyInvoked(body, c.end)) return false;
            if (paramNames(c.params).has(name)) return false; // 参数遮蔽，拿不到循环变量
            const ancestors = [];
            let cur = c;
            while (ancestors.length < 8) {
              const parent = closures.find((o) => o !== cur && o.start < cur.start && cur.end <= o.end);
              if (!parent) break;
              ancestors.push(parent);
              cur = parent;
            }
            if (ancestors.some((o) => paramNames(o.params).has(name))) return false;
            const own = ownBody(c);
            if (new RegExp(`\\b(?:var|let|const)\\s+${escapeRe(name)}\\b`).test(own)) return false;
            return new RegExp(`(?:^|[^\\w$.])${escapeRe(name)}\\b`).test(own);
          });
          if (!captured) continue;
          const line = lineOf(at);
          if (seen.has(line)) continue;
          seen.add(line);
          out.push({ line, col: 1, snippet: (ctx.lines[line - 1] || '').trim().slice(0, 200) });
        }
        loopRe.lastIndex = Math.max(loopRe.lastIndex, be + 1);
      }
      return out;
    },
  },
  {
    id: 'js-lost-this-binding',
    listNo: 'JS-2',
    lang: 'javascript',
    tier: 'heuristic',
    severity: 'warning',
    title: '把 `obj.method` 当回调传出去会丢掉 this，调用时 this 变成 undefined 或全局对象',
    fix: '传 `obj.method.bind(obj)`，或改成箭头函数 `(...args) => obj.method(...args)`。',
    ref: 'reference/javascript.md#js2',
    detect(ctx) {
      const names = methodsUsingThis(ctx.masked);
      if (!names.size) return [];
      const out = [];
      const seen = new Set();
      for (let i = 0; i < ctx.maskedLines.length; i++) {
        const line = ctx.maskedLines[i];
        for (const name of names) {
          const re = new RegExp(
            `(^|[^\\w$.])([A-Za-z_$][\\w$]*(?:\\.[A-Za-z_$][\\w$]*)*)\\.${escapeRe(name)}\\b`,
            'g'
          );
          let m;
          while ((m = re.exec(line)) !== null) {
            const after = line.slice(m.index + m[0].length);
            if (/^\s*\(/.test(after)) continue; // 直接调用，this 正常
            if (/^\s*\./.test(after)) continue; // .bind / .call / .apply 等，或别处继续取属性
            if (/^\s*=(?!=)/.test(after)) continue; // 给属性赋值，不是取值
            const before = line.slice(0, m.index + m[1].length).trimEnd();
            // 只有“当参数传”或“赋给变量”才算丢 this
            if (!/(?:[=,(\[{]|\.\.\.|\breturn|\?|:)$/.test(before)) continue;
            if (/\b(?:if|while|switch|catch|for)\s*\(\s*$/.test(before)) continue; // 条件里做真值判断，不是回调
            const key = `${i + 1}:${name}`;
            if (seen.has(key)) continue;
            seen.add(key);
            out.push({ line: i + 1, col: m.index + 1, snippet: (ctx.lines[i] || '').trim().slice(0, 200) });
          }
        }
      }
      return out;
    },
  },
  {
    id: 'js-loose-equality',
    listNo: 'JS-3',
    lang: 'javascript',
    tier: 'mechanical',
    severity: 'warning',
    title: '`==` / `!=` 会做隐式类型转换，`0 == ""`、`[] == false` 都是 true',
    fix: '用 `===` / `!==`；只想同时判 null/undefined 时保留 `== null` 这一种合法写法。',
    ref: 'reference/javascript.md#js3',
    detect(ctx) {
      const out = [];
      for (const hit of hits(ctx, /(?<![=!<>])(?:==|!=)(?!=)/)) {
        const line = ctx.maskedLines[hit.line - 1] || '';
        const after = line.slice(hit.col - 1 + hit.match[0].length);
        if (/^\s*(?:null|undefined)\b/.test(after)) continue; // `x == null` 是常用的 null/undefined 双判
        out.push(hit);
      }
      return out;
    },
  },
  {
    id: 'js-typeof-null',
    listNo: 'JS-4',
    lang: 'javascript',
    tier: 'mechanical',
    severity: 'error',
    title: '`typeof null === "object"`：typeof 通过之后直接访问属性会在 null 上抛 TypeError',
    fix: '加显式判空：`x !== null && typeof x === "object" && x.foo`，或统一用 `x?.foo` / `Object(x).foo`。',
    ref: 'reference/javascript.md#js4',
    detect(ctx) {
      const text = ctx.masked;
      const lineOf = lineIndex(text);
      const blocks = ifBlocks(text);
      const out = [];
      const seen = new Set();
      const re = /\btypeof\s+([A-Za-z_$][\w$]*)\s*===?/g;
      let m;
      while ((m = re.exec(text)) !== null) {
        const name = m[1];
        // 不能在这里用 \s* 吃掉尾部空白：被掩码的 'object' 已经变成空格，
        // \s* 会一路吃到右括号，偏移就错了。改为在原文里手动跳过空白。
        let rawAt = m.index + m[0].length;
        while (rawAt < ctx.code.length && /\s/.test(ctx.code[rawAt])) rawAt++;
        // 字符串内容在 masked 里是空格，只能回原文确认这个位置真的是 'object'
        const lit = /^(['"])([^'"]*)\1/.exec(ctx.code.slice(rawAt, rawAt + 32));
        if (!lit || lit[2] !== 'object') continue;
        const e = escapeRe(name);
        const cmpEnd = rawAt + lit[0].length;
        const accessRe = new RegExp(`(?:^|[^\\w$.])${e}\\s*(\\?\\.|\\.\\s*[A-Za-z_$]|\\[)`);
        const guardRe = new RegExp(
          `(?:${e}\\s*(?:===?|!==?)\\s*(?:null|undefined)|(?:null|undefined)\\s*(?:===?|!==?)\\s*${e}\\b|!\\s*${e}\\b(?!\\s*[.[(])|${e}\\s*&&|&&\\s*${e}\\b(?!\\s*[.[(])|\\?\\?\\s*${e}\\b(?!\\s*[.[(]))`
        );
        const owner = blocks.filter((b) => b.from < m.index && m.index < b.to).pop();
        let regionStart;
        let regionEnd;
        if (owner) {
          if (guardRe.test(text.slice(owner.condStart, owner.condEnd))) continue;
          regionStart = cmpEnd;
          regionEnd = owner.to;
        } else {
          const eol = text.indexOf('\n', cmpEnd);
          regionStart = cmpEnd;
          regionEnd = eol === -1 ? text.length : eol;
        }
        const region = text.slice(regionStart, regionEnd);
        const access = accessRe.exec(region);
        if (!access) continue;
        if (access[1].startsWith('?.')) continue; // 可选链本身是安全的
        if (guardRe.test(text.slice(regionStart, regionStart + access.index))) continue;
        const line = lineOf(m.index);
        if (seen.has(line)) continue;
        seen.add(line);
        out.push({ line, col: 1, snippet: (ctx.lines[line - 1] || '').trim().slice(0, 200) });
      }
      return out;
    },
  },
  {
    id: 'js-nan-comparison',
    listNo: 'JS-5',
    lang: 'javascript',
    tier: 'mechanical',
    severity: 'warning',
    title: '`NaN === NaN` 永远为 false，任何与 NaN 的比较都不会按预期成立',
    fix: '用 `Number.isNaN(x)` / `Number.isFinite(x)` 判断；需要“不等于 NaN”时写成 `!Number.isNaN(x)`。',
    ref: 'reference/javascript.md#js5',
    detect(ctx) {
      return hits(
        ctx,
        /(?:\b(?:Number\s*\.\s*)?NaN\b\s*(?:===?|!==?)|(?:===?|!==?)\s*\b(?:Number\s*\.\s*)?NaN\b)/
      );
    },
  },
  {
    id: 'js-forin-array',
    listNo: 'JS-6',
    lang: 'javascript',
    tier: 'mechanical',
    severity: 'warning',
    title: '`for...in` 遍历的是可枚举属性名（含原型链），拿到的是字符串下标而不是元素',
    fix: '数组用 `for...of` / `.forEach` / `.map`；要键值对用 `Object.entries()`，并考虑 `Object.hasOwn` 过滤。',
    ref: 'reference/javascript.md#js6',
    detect(ctx) {
      const out = [];
      const re = /\bfor\s*\(\s*(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s+in\s+([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)?)\s*\)/;
      for (let i = 0; i < ctx.maskedLines.length; i++) {
        const m = re.exec(ctx.maskedLines[i]);
        if (!m) continue;
        const name = m[2].split('.').pop();
        const e = escapeRe(name);
        const arrayLit = new RegExp(`\\b${e}\\s*=\\s*\\[`).test(ctx.masked);
        const arrayNew = new RegExp(`\\b${e}\\s*=\\s*new\\s+Array\\b`).test(ctx.masked);
        const objLit = new RegExp(`\\b${e}\\s*=\\s*\\{`).test(ctx.masked);
        const objNew = new RegExp(`\\b${e}\\s*=\\s*new\\s+(?!Array\\b)[A-Za-z_$]`).test(ctx.masked);
        if ((objLit || objNew) && !(arrayLit || arrayNew)) continue; // 有对象字面量证据时不要指认成数组
        if (!(arrayLit || arrayNew || /list|arr|items/i.test(name))) continue;
        out.push({ line: i + 1, col: m.index + 1, snippet: (ctx.lines[i] || '').trim().slice(0, 200) });
      }
      return out;
    },
  },
  {
    id: 'js-sort-default',
    listNo: 'JS-7',
    lang: 'javascript',
    tier: 'mechanical',
    severity: 'warning',
    title: '`sort()` 不传比较函数时按字符串排序（10 排在 2 前面），而且原地修改数组',
    fix: '数字用 `arr.sort((a, b) => a - b)`；不想改原数组用 `[...arr].sort(...)` 或 `arr.toSorted(...)`。',
    ref: 'reference/javascript.md#js7',
    detect(ctx) {
      return hits(ctx, /\.\s*sort\s*\(\s*\)/);
    },
  },
  {
    id: 'js-settimeout-zero',
    listNo: 'JS-8',
    lang: 'javascript',
    tier: 'heuristic',
    severity: 'advisory',
    title: '`setTimeout(fn, 0)` 不是立即执行，只是排到宏任务队列；紧跟其后的同步代码读不到回调的写入',
    fix: '要顺序执行就把代码直接内联、用 `queueMicrotask`，或把后续逻辑放到回调/`await` 之后。',
    ref: 'reference/javascript.md#js8',
    detect(ctx) {
      const text = ctx.masked;
      const lineOf = lineIndex(text);
      const out = [];
      const re = /\bsetTimeout\s*\(/g;
      let m;
      while ((m = re.exec(text)) !== null) {
        const po = m.index + m[0].length - 1;
        const pc = closeOf(text, po, '(', ')');
        const args = splitTop(text.slice(po + 1, pc), ',');
        if (args.length < 2 || args[1].trim() !== '0') continue;
        const line = lineOf(m.index);
        // 注释内容在 masked 里已被空格替换，“立即”这类说明只能回原文看注释。
        const near = [ctx.lines[line - 2] || '', ctx.lines[line - 1] || '', ctx.lines[line] || ''];
        const commentSaysNow = near.some((raw) => {
          const c = /(?:\/\/|\/\*)(.*)$/.exec(raw);
          return c && /立即|马上|同步|immediately|right away|right after|synchronously/i.test(c[1]);
        });
        let readsAfter = false;
        const assigns = [...args[0].matchAll(/\b([A-Za-z_$][\w$]*)\s*=(?!=)/g)].map((a) => a[1]);
        if (assigns.length) {
          const nl1 = text.indexOf('\n', pc);
          const nl2 = nl1 === -1 ? -1 : text.indexOf('\n', nl1 + 1);
          const nl3 = nl2 === -1 ? -1 : text.indexOf('\n', nl2 + 1);
          const after = text.slice(pc + 1, nl3 === -1 ? text.length : nl3);
          readsAfter = assigns.some((name) => new RegExp(`\\b${escapeRe(name)}\\b`).test(after));
        }
        if (!commentSaysNow && !readsAfter) continue;
        out.push({ line, col: 1, snippet: (ctx.lines[line - 1] || '').trim().slice(0, 200) });
      }
      return out;
    },
  },
];
