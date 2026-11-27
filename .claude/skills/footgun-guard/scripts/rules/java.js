import { hits, matches } from '../engine/context.js';

// GuardList · Java 8 条。
// 7 条能在语法层判定；泛型擦除是语言事实（`instanceof T` 根本编译不过、
// `new T[]` 也编译不过），单行文本里判定不出"这里真的丢了类型信息"，
// 所以整条留在 manual，只把具体写法提示在 fix 里。

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// 从 openAt 所在的 ( [ { 找配对的收括号下标；找不到返回 -1。
function matchBracket(text, openAt) {
  const open = text[openAt];
  const close = { '(': ')', '[': ']', '{': '}' }[open];
  if (!close) return -1;
  let depth = 0;
  for (let i = openAt; i < text.length; i++) {
    if (text[i] === open) depth += 1;
    else if (text[i] === close) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function skipSpace(text, at) {
  let i = at;
  while (i < text.length && /\s/.test(text[i])) i++;
  return i;
}

// masked 文本的绝对下标 → 1 基行列；masked 长度与原文一致，行号可直接用。
function pos(text, at) {
  const before = text.slice(0, at);
  return { line: before.split('\n').length, col: at - before.lastIndexOf('\n') };
}

const snip = (ctx, line) => (ctx.lines[line - 1] || '').trim().slice(0, 200);

function hitAt(ctx, at) {
  const p = pos(ctx.masked, at);
  return { line: p.line, col: p.col, snippet: snip(ctx, p.line) };
}

const WRAPPERS = 'Integer|Long|Double|Float|Short|Byte|Character|Boolean';

export const rules = [
  {
    id: 'java-autoboxing-npe',
    listNo: 'JAVA-1',
    lang: 'java',
    tier: 'heuristic',
    severity: 'error',
    title: '从 Map/包装类型取值直接赋给基本类型：null 时自动拆箱抛 NPE（可能）',
    fix: '先留成包装类型再判空：`Integer v = map.get(k); if (v == null) { ... } int n = v;`；或 `map.getOrDefault(k, 0)`。',
    ref: 'reference/java.md#java1',
    detect(ctx) {
      const out = [];
      const wrapperVars = new Set();
      for (const m of ctx.masked.matchAll(new RegExp(`\\b(?:${WRAPPERS})\\s+([A-Za-z_]\\w*)\\s*(?:=|;|,|\\)|:)`, 'g'))) {
        wrapperVars.add(m[1]);
      }
      const wrapperMethods = new Set();
      for (const m of ctx.masked.matchAll(new RegExp(`\\b(?:${WRAPPERS})\\s+([A-Za-z_]\\w*)\\s*\\(`, 'g'))) {
        wrapperMethods.add(m[1]);
      }

      const primRe = /\b(int|long|double|float|short|byte|char|boolean)\s+([A-Za-z_]\w*)\s*=\s*([^;]+);/g;
      let m;
      while ((m = primRe.exec(ctx.masked)) !== null) {
        const rhs = m[3];
        // 有显式判空/兜底就不算这个坑。
        if (/\bnull\b|\bObjects\s*\.\s*requireNonNull\b/.test(rhs)) continue;
        let why = null;
        const get = /\b([A-Za-z_]\w*)\s*\.\s*(get|remove|poll|peek|first|last|next|element)\s*\(/.exec(rhs);
        if (get) why = `${get[1]}.${get[2]}()`;
        const bare = /^\s*([A-Za-z_]\w*)\s*$/.exec(rhs);
        if (!why && bare && wrapperVars.has(bare[1])) why = bare[1];
        const call = /^\s*([A-Za-z_]\w*)\s*\(/.exec(rhs);
        if (!why && call && wrapperMethods.has(call[1])) why = `${call[1]}()`;
        if (!why) {
          for (const name of wrapperVars) {
            if (new RegExp(`\\b${esc(name)}\\b`).test(rhs)) {
              why = name;
              break;
            }
          }
        }
        if (!why) continue;
        const at = hitAt(ctx, m.index);
        out.push({ ...at, snippet: `${m[2]} 由 ${why} 拆箱，可能是 null :: ${at.snippet}` });
      }
      return out;
    },
  },
  {
    id: 'java-reference-equality',
    listNo: 'JAVA-2',
    lang: 'java',
    tier: 'mechanical',
    severity: 'error',
    title: '用 == 比较 String/包装类型比较的是引用；Integer 缓存 -128..127 会给出"看起来对"的结果',
    fix: '值比较用 `a.equals(b)` 或 `Objects.equals(a, b)`；常量放左边可顺带防空。不要用 == 比较 String/包装类型，缓存边界外一定不等。',
    ref: 'reference/java.md#java2',
    detect(ctx) {
      const out = [];
      const refVars = new Set();
      for (const m of ctx.masked.matchAll(
        /\b(?:String|Integer|Long|Double|Float|Short|Byte|Character|Boolean|BigInteger|BigDecimal)\s+([A-Za-z_]\w*)\s*(?:=|;|,|\)|:)/g,
      )) {
        refVars.add(m[1]);
      }
      if (!refVars.size) return out;

      // 两侧都是本文件里能确认的引用类型变量时才报，避免把 int/枚举比较算进来。
      const pair = /\b([A-Za-z_]\w*)\s*(==|!=)\s*([A-Za-z_]\w*)\b/g;
      let m;
      while ((m = pair.exec(ctx.masked)) !== null) {
        const left = m[1];
        const right = m[3];
        if (left === 'null' || right === 'null' || left === 'this' || right === 'this') continue;
        if (!refVars.has(left) || !refVars.has(right)) continue;
        const at = hitAt(ctx, m.index);
        out.push({ ...at, snippet: `${left} ${m[2]} ${right} 比的是引用 :: ${at.snippet}` });
      }

      // 另一侧是字符串字面量时会被 mask 成空格：`if (s == "OK")`。
      for (const h of hits(ctx, /\b([A-Za-z_]\w*)\s*[=!]=\s*[),;]/)) {
        if (!refVars.has(h.match[1])) continue;
        out.push({ line: h.line, col: h.col, snippet: `${h.match[1]} 与字符串字面量做引用比较 :: ${h.snippet}` });
      }
      return out;
    },
  },
  {
    id: 'java-type-erasure',
    listNo: 'JAVA-3',
    lang: 'java',
    tier: 'manual',
    severity: 'advisory',
    title: '泛型擦除：运行时没有类型信息，instanceof T / new T[] / 重载区分都做不到',
    fix: '把类型当成参数传：`Class<T> type` + `type.cast(x)` / `Array.newInstance(type, n)`；泛型重载改成不同方法名；需要在容器里判元素类型就存 `Class<?>` 或显式包装类。',
    ref: 'reference/java.md#java3',
  },
  {
    id: 'java-modify-collection-in-foreach',
    listNo: 'JAVA-4',
    lang: 'java',
    tier: 'heuristic',
    severity: 'error',
    title: '增强 for 遍历时改同一个集合的结构，下一次迭代抛 ConcurrentModificationException',
    fix: '用迭代器：`Iterator<T> it = list.iterator(); while (it.hasNext()) { if (bad(it.next())) it.remove(); }`；或 `list.removeIf(x -> bad(x));`，或先收集再 `removeAll`。',
    ref: 'reference/java.md#java4',
    detect(ctx) {
      const out = [];
      // 逐个 for 找配对的 `)`：旧正则 `([^)]*)\)` 会被迭代表达式内部的 `)`
      // 截住，`for (String k : m.keySet())` 这类形式永远匹配不到——也就是漏报。
      const re = /\bfor\s*\(/g;
      let m;
      while ((m = re.exec(ctx.masked)) !== null) {
        const open = m.index + m[0].length - 1;
        const close = matchBracket(ctx.masked, open);
        if (close === -1) continue;
        const header = ctx.masked.slice(open + 1, close);
        if (header.includes(';')) continue; // 老式三段式 for
        const colon = header.indexOf(':');
        if (colon === -1) continue;

        const brace = skipSpace(ctx.masked, close + 1);
        if (ctx.masked[brace] !== '{') continue; // 单语句循环体不判
        const bodyEnd = matchBracket(ctx.masked, brace);
        if (bodyEnd === -1) continue;

        const expr = header.slice(colon + 1).replace(/\bthis\s*\.\s*/g, '');
        const lead = /^\s*([A-Za-z_]\w*)/.exec(expr);
        if (!lead) continue;
        const coll = lead[1];
        const body = ctx.masked.slice(brace, bodyEnd + 1);
        const mod = new RegExp(
          `\\b${esc(coll)}\\s*\\.\\s*(?:remove|removeAll|add|addAll|clear|retainAll)\\s*\\(`,
        ).exec(body);
        if (!mod) continue;
        const at = hitAt(ctx, brace + mod.index);
        out.push({ ...at, snippet: `遍历 ${coll} 的过程中改了它的结构 :: ${at.snippet}` });
      }
      return out;
    },
  },
  {
    id: 'java-simpledateformat-not-threadsafe',
    listNo: 'JAVA-5',
    lang: 'java',
    tier: 'heuristic',
    severity: 'warning',
    title: 'SimpleDateFormat 不是线程安全的：static 字段被所有线程共享时会解析错乱或抛异常（可能）',
    fix: '改用 `DateTimeFormatter`（不可变、线程安全）；短期要么每次 new 一个局部变量，要么 `ThreadLocal<SimpleDateFormat>`，加锁会串行化。',
    ref: 'reference/java.md#java5',
    detect(ctx) {
      const out = [];
      const re = /((?:(?:private|public|protected|static|final|transient|volatile)\s+)+)(?:[\w$]+\s*\.\s*)*SimpleDateFormat\s+([A-Za-z_]\w*)/g;
      let m;
      while ((m = re.exec(ctx.masked)) !== null) {
        const mods = m[1];
        // 只有 static 字段才是"被所有线程共享"；每次 new 的实例字段与局部变量都安全。
        if (!/\bstatic\b/.test(mods)) continue;
        const at = hitAt(ctx, m.index);
        out.push({ ...at, snippet: `SimpleDateFormat static 字段被所有线程共享 :: ${at.snippet}` });
      }
      return out;
    },
  },
  {
    id: 'java-equals-hashcode-mismatch',
    listNo: 'JAVA-6',
    lang: 'java',
    tier: 'heuristic',
    severity: 'warning',
    title: 'equals 与 hashCode 不一致：对象放进 HashMap/HashSet 后"取不出来"',
    fix: '两者一起覆写，且用同一组字段：`@Override public boolean equals(Object o) {...}` + `@Override public int hashCode() { return Objects.hash(a, b); }`（或交给 IDE/Lombok/record）。',
    ref: 'reference/java.md#java6',
    detect(ctx) {
      const out = [];
      const eq = [...ctx.masked.matchAll(/\bboolean\s+equals\s*\(\s*Object\b/g)];
      const hc = [...ctx.masked.matchAll(/\bint\s+hashCode\s*\(\s*\)/g)];
      const push = (list, msg) => {
        for (const m of list) {
          const at = hitAt(ctx, m.index);
          out.push({ ...at, snippet: `${msg} :: ${at.snippet}` });
        }
      };
      if (eq.length && !hc.length) push(eq, '只覆写了 equals，没覆写 hashCode');
      else if (hc.length && !eq.length) push(hc, '只覆写了 hashCode，没覆写 equals');
      return out;
    },
  },
  {
    id: 'java-empty-or-broad-catch',
    listNo: 'JAVA-7',
    lang: 'java',
    tier: 'mechanical',
    severity: 'warning',
    title: '空 catch 或过宽的 catch 把异常吞掉：失败被当成成功，排障时没有任何线索',
    fix: '至少往上抛：`catch (Exception e) { throw new IllegalStateException("...", e); }`；只捕具体类型，确实要忽略就在 catch 里写清理由并留日志。',
    ref: 'reference/java.md#java7',
    detect(ctx) {
      const out = [];
      const seen = new Set();

      // 空 catch：花括号之间只有空白。
      for (const hit of matches(ctx, /\bcatch\s*\([^)]*\)\s*\{\s*\}/)) {
        if (seen.has(hit.line)) continue;
        seen.add(hit.line);
        out.push({ line: hit.line, col: hit.col, snippet: `空 catch 吞掉异常 :: ${hit.snippet}` });
      }

      // 过宽的 catch 且不重抛、也不返回/跳出：异常只被记了一笔。
      const re = /\bcatch\s*\(\s*(?:Exception|Throwable|RuntimeException)\s+([A-Za-z_]\w*)\s*\)\s*\{/g;
      let m;
      while ((m = re.exec(ctx.masked)) !== null) {
        const brace = m.index + m[0].length - 1;
        const close = matchBracket(ctx.masked, brace);
        if (close === -1) continue;
        const body = ctx.masked.slice(brace + 1, close);
        if (/\bthrow\b|\breturn\b|\bbreak\b|\bcontinue\b|\bSystem\s*\.\s*exit\b/.test(body)) continue;
        const at = hitAt(ctx, m.index);
        if (seen.has(at.line)) continue;
        seen.add(at.line);
        out.push({ ...at, snippet: `catch (${m[1]}) 只记录不重抛 :: ${at.snippet}` });
      }
      return out;
    },
  },
  {
    id: 'java-optional-misuse',
    listNo: 'JAVA-8',
    lang: 'java',
    tier: 'mechanical',
    severity: 'error',
    title: 'Optional 误用：of(null) 立刻抛 NPE，get() 在空时抛 NoSuchElementException',
    fix: '可能为空用 `Optional.ofNullable(x)`；取值用 `orElse` / `orElseGet` / `orElseThrow` / `ifPresent`，不要直接 `get()`。',
    ref: 'reference/java.md#java8',
    detect(ctx) {
      const out = [];
      for (const h of hits(ctx, /\bOptional\s*\.\s*of\s*\(\s*null\s*\)/)) {
        out.push({ line: h.line, col: h.col, snippet: `Optional.of(null) 必然抛 NPE :: ${h.snippet}` });
      }
      const opts = new Set();
      for (const m of ctx.masked.matchAll(/\bOptional\s*<[^;{}]*?>\s+([A-Za-z_]\w*)\s*(?:=|;|,|\)|:)/g)) {
        opts.add(m[1]);
      }
      for (const name of opts) {
        for (const h of hits(ctx, new RegExp(`\\b${esc(name)}\\s*\\.\\s*get\\s*\\(\\s*\\)`))) {
          out.push({ line: h.line, col: h.col, snippet: `Optional.get() 在空时抛异常 :: ${h.snippet}` });
        }
      }
      return out;
    },
  },
];
