import { hits } from '../engine/context.js';

// GuardList · Go 7 条。
//
// Go 没有字符串里的花括号问题（masked 已把字符串换成空格），但 rune 字面量
// （'{'）没被遮；这里的配平只在函数/循环体内使用，普通代码里 rune 花括号很少见。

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

function escapeRe(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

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

// 体内嵌套的 func 字面量区间：落在里面的 return / defer 不属于外层函数/循环。
function nestedFuncRanges(text) {
  const out = [];
  for (const m of text.matchAll(/\bfunc\b/g)) {
    const b = text.indexOf('{', m.index);
    if (b === -1) continue;
    out.push([m.index, closeOf(text, b, '{', '}')]);
  }
  return out;
}

// 找到所有 go 函数声明：参数区、结果区、函数体。
// 只认具名函数/方法；`var f func(int) error` 这类函数类型不算声明。
function goFunctions(text) {
  const out = [];
  const re = /\bfunc\s*(?:\([^)]*\)\s*[A-Za-z_]\w*\s*\(|[A-Za-z_]\w*\s*\()/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    const po = m.index + m[0].length - 1;
    const pc = closeOf(text, po, '(', ')');
    let i = pc + 1;
    let brace = -1;
    while (i < text.length) {
      const rest = text.slice(i);
      const skip = /^(?:interface|struct)\s*\{/.exec(rest);
      if (skip) {
        i = closeOf(text, i + skip[0].length - 1, '{', '}') + 1;
        continue;
      }
      if (text[i] === '{') {
        brace = i;
        break;
      }
      if (text[i] === ';') break; // 接口方法声明，没有函数体
      i++;
    }
    if (brace === -1) continue;
    out.push({
      results: text.slice(pc + 1, brace),
      bodyStart: brace,
      bodyEnd: closeOf(text, brace, '{', '}'),
    });
    re.lastIndex = Math.max(re.lastIndex, brace);
  }
  return out;
}

// 类型化 nil 指针的声明位置（声明之后才算“可能是 nil”）。
function ptrDeclOffset(text, name) {
  const esc = escapeRe(name);
  const varRe = new RegExp(`\\bvar\\s+${esc}\\s+\\*[A-Za-z_]\\w*`);
  const vm = varRe.exec(text);
  if (vm) {
    const eol = text.indexOf('\n', vm.index);
    const rest = text.slice(vm.index + vm[0].length, eol === -1 ? text.length : eol);
    if (/^\s*=/.test(rest)) return -1; // 声明时就初始化了，不能断言是 nil
    return vm.index + vm[0].length;
  }
  const castRe = new RegExp(`\\b${esc}\\s*:?=\\s*\\(\\s*\\*\\s*[A-Za-z_]\\w*\\s*\\)\\s*\\(\\s*nil\\s*\\)`);
  const cm = castRe.exec(text);
  return cm ? cm.index + cm[0].length : -1;
}

// 声明之后如果又被赋值，就不能断言它此刻一定是 nil。
function reassignedAfter(text, name, from, to) {
  if (from < 0 || from >= to) return false;
  return new RegExp(`\\b${escapeRe(name)}\\s*=(?!=)`).test(text.slice(from, to));
}

export const rules = [
  {
    id: 'go-nil-interface',
    listNo: 'GO-1',
    lang: 'go',
    tier: 'heuristic',
    severity: 'warning',
    title: '接口的 nil 陷阱：接口里装着 `(*T)(nil)` 时 interface != nil，判空会误判成有值',
    fix: '返回 error 时直接 `return nil`；必须返回指针时在函数内先判 `if p == nil { return nil }`，不要靠调用方判接口。',
    ref: 'reference/go.md#go1',
    detect(ctx) {
      const text = ctx.masked;
      const lineOf = lineIndex(text);
      const out = [];
      const seen = new Set();
      const push = (pos) => {
        const line = lineOf(pos);
        if (seen.has(line)) return;
        seen.add(line);
        out.push({ line, col: 1, snippet: (ctx.lines[line - 1] || '').trim().slice(0, 200) });
      };

      const ptrs = new Set();
      for (const m of text.matchAll(/\bvar\s+([A-Za-z_]\w*)\s+\*[A-Za-z_]\w*/g)) ptrs.add(m[1]);
      for (const m of text.matchAll(/\b([A-Za-z_]\w*)\s*:?=\s*\(\s*\*\s*[A-Za-z_]\w*\s*\)\s*\(\s*nil\s*\)/g)) ptrs.add(m[1]);

      const ifaces = new Set();
      for (const m of text.matchAll(/\bvar\s+([A-Za-z_]\w*)\s+(?:error|any|interface\s*\{\s*\})/g)) ifaces.add(m[1]);
      for (const m of text.matchAll(/\b([A-Za-z_]\w*)\s+(?:error|any|interface\s*\{\s*\})\s*(?:[,)=\n{]|\{)/g)) ifaces.add(m[1]);

      const ptrAlt = ptrs.size ? [...ptrs].map(escapeRe).join('|') : '(?!)';
      const nilRhs = `(?:\\(\\s*\\*\\s*[A-Za-z_]\\w*\\s*\\)\\s*\\(\\s*nil\\s*\\)|(?:${ptrAlt})\\b)`;

      for (const name of ifaces) {
        if (ptrs.has(name)) continue;
        const esc = escapeRe(name);
        const at = [];
        const srcs = [
          new RegExp(`\\b${esc}\\s*(?::=|=)\\s*${nilRhs}`, 'g'),
          new RegExp(`\\bvar\\s+${esc}\\s+(?:error|any|interface\\s*\\{\\s*\\})\\s*=\\s*${nilRhs}`, 'g'),
        ];
        for (const re of srcs) {
          let m;
          while ((m = re.exec(text)) !== null) {
            const rhs = m[0].slice(m[0].indexOf('=') + 1).trim();
            if (/^\(\s*\*\s*[A-Za-z_]\w*\s*\)\s*\(\s*nil\s*\)$/.test(rhs)) {
              at.push(m.index);
              continue;
            }
            const pn = /^([A-Za-z_]\w*)$/.exec(rhs);
            if (!pn || !ptrs.has(pn[1])) continue;
            const d = ptrDeclOffset(text, pn[1]);
            if (reassignedAfter(text, pn[1], d, m.index)) continue;
            at.push(m.index);
          }
        }
        if (!at.length) continue;
        const cmpRe = new RegExp(`\\b${esc}\\s*(?:!=|==)\\s*nil\\b|\\bnil\\s*(?:!=|==)\\s*${esc}\\b`, 'g');
        let cm;
        while ((cm = cmpRe.exec(text)) !== null) {
          const valid = at.some((p) => {
            if (p >= cm.index) return false;
            // 之后又被赋成别的值，就不能把这次判空归因于类型化 nil
            return !new RegExp(`\\b${esc}\\s*=(?!=)`).test(text.slice(p + 1, cm.index));
          });
          if (!valid) continue;
          push(cm.index);
          break;
        }
      }

      // 函数直接把类型化 nil 指针当 error/interface 返回：调用方的 err != nil 会成立。
      for (const fn of goFunctions(text)) {
        if (!/\berror\b|\bany\b|\binterface\b/.test(fn.results)) continue;
        const body = text.slice(fn.bodyStart, fn.bodyEnd + 1);
        const nested = nestedFuncRanges(body);
        const retRe = /\breturn\b([^\n;]*)/g;
        let rm;
        while ((rm = retRe.exec(body)) !== null) {
          if (nested.some(([s, e]) => rm.index >= s && rm.index <= e)) continue;
          const expr = rm[1].trim();
          const abs = fn.bodyStart + rm.index;
          if (/^\(\s*\*\s*[A-Za-z_]\w*\s*\)\s*\(\s*nil\s*\)/.test(expr)) {
            push(abs);
            continue;
          }
          let hitName = null;
          for (const w of expr.matchAll(/[A-Za-z_]\w*/g)) {
            if (!ptrs.has(w[0])) continue;
            const d = ptrDeclOffset(text, w[0]);
            if (d === -1 || d > abs) continue;
            if (reassignedAfter(text, w[0], d, abs)) continue;
            hitName = w[0];
            break;
          }
          if (hitName) push(abs);
        }
      }
      return out;
    },
  },
  {
    id: 'go-goroutine-leak',
    listNo: 'GO-2',
    lang: 'go',
    tier: 'heuristic',
    severity: 'warning',
    title: 'goroutine 泄漏（可能）：在没有 ctx/done/select 退出路径时阻塞在 channel 收发上，会永久占住',
    fix: '给收发加 `select { case ...: case <-ctx.Done(): return }`，或用带 buffer / 关闭信号的 channel，保证每条阻塞路径都有出口。',
    ref: 'reference/go.md#go2',
    detect(ctx) {
      const text = ctx.masked;
      const lineOf = lineIndex(text);
      const out = [];
      const re = /\bgo\s+func\b/g;
      let m;
      while ((m = re.exec(text)) !== null) {
        const bs = text.indexOf('{', m.index);
        if (bs === -1) continue;
        const be = closeOf(text, bs, '{', '}');
        const body = text.slice(bs, be + 1);
        if (/\b(?:select|context|ctx|done|quit|stop|cancel|timeout|deadline)\b/.test(body)) continue;
        if (/\btime\s*\.\s*After\b/.test(body)) continue;
        // 去掉 <-chan / chan<- 这类类型写法之后，剩下的 <- 才是真的收发操作
        const ops = body.replace(/<-\s*chan\b/g, '').replace(/\bchan\s*<-/g, '');
        if (!/<-/.test(ops)) continue;
        // 文件里另一侧有配对的收发/关闭，说明这条通道大概率有人消费，不判泄漏
        const outside = text.slice(0, bs) + text.slice(be + 1);
        const send = /\b([A-Za-z_]\w*)\s*<-/.exec(ops);
        const recv = /<-\s*([A-Za-z_]\w*)/.exec(ops);
        if (send) {
          const ch = escapeRe(send[1]);
          if (new RegExp(`(?:<-\\s*${ch}\\b|\\brange\\s+${ch}\\b)`).test(outside)) continue;
        } else if (recv) {
          const ch = escapeRe(recv[1]);
          if (new RegExp(`\\b${ch}\\s*<-`).test(outside)) continue;
        }
        out.push({ line: lineOf(m.index), col: 1, snippet: (ctx.lines[lineOf(m.index) - 1] || '').trim().slice(0, 200) });
      }
      return out;
    },
  },
  {
    id: 'go-slice-alias-append',
    listNo: 'GO-3',
    lang: 'go',
    tier: 'heuristic',
    severity: 'warning',
    title: '切片底层数组共享（可能）：`b := a[:]` 之后 `append(b, ...)` 可能写进 a 的底层数组，悄悄改掉 a',
    fix: '需要独立副本时用 `b := append([]T(nil), a...)` / `slices.Clone(a)`；复用同一数组时写明容量约束。',
    ref: 'reference/go.md#go3',
    detect(ctx) {
      const text = ctx.masked;
      const lineOf = lineIndex(text);
      const out = [];
      const re = /\b([A-Za-z_]\w*)\s*:?=\s*([A-Za-z_]\w*)\s*\[([^\]\n]*)\]/g;
      let m;
      while ((m = re.exec(text)) !== null) {
        if (!m[3].includes(':')) continue; // 只要切片表达式 a[:]、a[i:j]
        const esc = escapeRe(m[1]);
        const after = text.slice(m.index + m[0].length);
        if (!new RegExp(`\\bappend\\s*\\(\\s*${esc}\\s*,`).test(after)) continue;
        const line = lineOf(m.index);
        out.push({ line, col: 1, snippet: (ctx.lines[line - 1] || '').trim().slice(0, 200) });
      }
      return out;
    },
  },
  {
    id: 'go-nil-map-write',
    listNo: 'GO-4',
    lang: 'go',
    tier: 'heuristic',
    severity: 'error',
    title: '向 nil map 写入会直接 panic："assignment to entry in nil map"',
    fix: '声明后立刻 `m = make(map[K]V)`（或 `m := map[K]V{}`）；注意读 nil map 和 delete 是安全的，只有写会 panic。',
    ref: 'reference/go.md#go4',
    detect(ctx) {
      const text = ctx.masked;
      const lineOf = lineIndex(text);
      const out = [];
      const re = /\bvar\s+([A-Za-z_]\w*)\s+map\s*\[/g;
      let m;
      while ((m = re.exec(text)) !== null) {
        const name = m[1];
        const declEnd = m.index + m[0].length;
        const lineEnd = text.indexOf('\n', m.index);
        if (/=\s*\S/.test(text.slice(declEnd, lineEnd === -1 ? text.length : lineEnd))) continue;
        const esc = escapeRe(name);
        const writeRe = new RegExp(
          `\\b${esc}\\s*\\[[^\\]\\n]*\\]\\s*(?:[-+*/%&|^]?=)(?!=)|\\b${esc}\\s*\\[[^\\]\\n]*\\]\\s*(?:\\+\\+|--)`,
          'g'
        );
        writeRe.lastIndex = declEnd;
        const w = writeRe.exec(text);
        if (!w) continue;
        if (new RegExp(`\\b${esc}\\s*=(?!=)`).test(text.slice(declEnd, w.index))) continue; // 中途被 make/赋值初始化过
        const line = lineOf(w.index);
        out.push({ line, col: 1, snippet: (ctx.lines[line - 1] || '').trim().slice(0, 200) });
      }
      return out;
    },
  },
  {
    id: 'go-defer-in-loop',
    listNo: 'GO-5',
    lang: 'go',
    tier: 'mechanical',
    severity: 'warning',
    title: '循环里的 defer 会一直累积到函数返回才执行，句柄/锁可能耗尽',
    fix: '把循环体抽成小函数，让 defer 在每次迭代结束时执行；或改成显式 `f.Close()` 并在错误路径上处理。',
    ref: 'reference/go.md#go5',
    detect(ctx) {
      const text = ctx.masked;
      const lineOf = lineIndex(text);
      const out = [];
      const loopRe = /\bfor\b/g;
      let m;
      while ((m = loopRe.exec(text)) !== null) {
        const lineEnd = text.indexOf('\n', m.index);
        const stop = lineEnd === -1 ? text.length : lineEnd;
        const ob = text.lastIndexOf('{', stop);
        if (ob < m.index) continue; // 头部跨行时没有可靠块边界，跳过
        const be = closeOf(text, ob, '{', '}');
        const body = text.slice(ob + 1, be);
        const nested = nestedFuncRanges(body);
        const dRe = /\bdefer\b/g;
        let d;
        while ((d = dRe.exec(body)) !== null) {
          if (nested.some(([s, e]) => d.index >= s && d.index <= e)) continue; // 闭包里的 defer 不累积
          const line = lineOf(ob + 1 + d.index);
          out.push({ line, col: 1, snippet: (ctx.lines[line - 1] || '').trim().slice(0, 200) });
        }
        loopRe.lastIndex = Math.max(loopRe.lastIndex, be + 1);
      }
      return out;
    },
  },
  {
    id: 'go-type-assert-panic',
    listNo: 'GO-6',
    lang: 'go',
    tier: 'mechanical',
    severity: 'error',
    title: '`x.(T)` 单返回值形式在类型不符时直接 panic；应使用 comma-ok 形式',
    fix: '写成 `v, ok := x.(T)` 并处理 `!ok`；类型分支用 `switch v := x.(type)`。',
    ref: 'reference/go.md#go6',
    detect(ctx) {
      const out = [];
      const re = /([A-Za-z_]\w*(?:(?:\s*\.\s*[A-Za-z_]\w*)|(?:\[[^\]\n]*\]))*)\s*\.\s*\(\s*([A-Za-z_*\[][^()\n]*?)\s*\)/g;
      for (const hit of hits(ctx, re)) {
        const type = hit.match[2].trim();
        if (!type || type === 'type') continue; // 类型 switch 的 x.(type)
        const line = ctx.maskedLines[hit.line - 1] || '';
        const before = line.slice(0, hit.col - 1);
        if (/,\s*[A-Za-z_]\w*\s*(?::=|=)\s*$/.test(before)) continue; // v, ok := x.(T)
        out.push(hit);
      }
      return out;
    },
  },
  {
    id: 'go-int-truncation',
    listNo: 'GO-7',
    lang: 'go',
    tier: 'heuristic',
    severity: 'warning',
    title: '整数窄化转换（可能）静默截断：Go 的转换不检查范围，超出部分直接丢高位',
    fix: '转换前显式判范围（`if v > math.MaxInt32 || v < math.MinInt32 { ... }`），或改用更宽的类型/strconv 解析。',
    ref: 'reference/go.md#go7',
    detect(ctx) {
      const out = [];
      const text = ctx.masked;
      const starts = [0];
      for (let i = 0; i < text.length; i++) if (text[i] === '\n') starts.push(i + 1);
      const re = /\b(int8|int16|int32|uint8|uint16|uint32|byte)\s*\(\s*([^()\n]+?)\s*\)/g;
      for (const hit of hits(ctx, re)) {
        const line = ctx.maskedLines[hit.line - 1] || '';
        const at = hit.col - 1;
        if (at > 0 && /[\]\w.]/.test(line[at - 1])) continue; // []byte(s) 之类类型字面量的一部分
        const arg = hit.match[2].trim();
        if (/^-?(?:0x[0-9a-fA-F_]+|\d[\d_]*(?:\.\d+)?)$/.test(arg)) continue; // 常量转换编译期就会检查溢出
        if (/^[-+*/%()\s\d_.]+$/.test(arg)) continue; // 纯数字常量表达式，同样在编译期检查
        if (/^'.*'$/.test(arg)) continue;
        if (/\b(?:Max|Min)\w*\b/.test(arg)) continue;
        const abs = starts[hit.line - 1] + at;
        const pre = text.slice(Math.max(0, abs - 220), abs);
        if (/\bif\b/.test(pre) && /(?:<=|>=|<|>)\s*(?:\d[\d_]*|0x[0-9a-fA-F]+|math\.(?:Max|Min)\w+)/.test(pre)) continue;
        out.push(hit);
      }
      return out;
    },
  },
];
