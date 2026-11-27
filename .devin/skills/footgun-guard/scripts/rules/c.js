import { hits } from '../engine/context.js';

// GuardList · C 12 条。
// 可判定的做成规则；需要数据流才能判定的一条（有符号溢出的 UB）诚实地留在
// manual，因为"编译器会不会优化掉这个检查"取决于优化级别和周边代码。

const PRINTF = /\b(?:printf|fprintf|sprintf|snprintf|vprintf|vfprintf|vsprintf|vsnprintf)\s*\(/;

export const rules = [
  {
    id: 'c-realloc-overwrite',
    listNo: 'C-1',
    lang: 'c',
    tier: 'mechanical',
    severity: 'error',
    title: 'realloc 先覆盖后检查：失败时原指针丢失，内存泄漏',
    fix: '`void *tmp = realloc(p, n); if (!tmp) { /* 处理，保留 p */ } p = tmp;`',
    ref: 'reference/c.md#c1',
    detect(ctx) {
      return hits(ctx, /\b([A-Za-z_]\w*)\s*=\s*realloc\s*\([^;]*\b\1\b/);
    },
  },
  {
    id: 'c-sizeof-array-param',
    listNo: 'C-2',
    lang: 'c',
    tier: 'heuristic',
    severity: 'error',
    title: '数组退化：函数参数里的 sizeof(arr) 是 sizeof(指针)，不是数组大小',
    fix: '把长度作为额外参数传进来，或用 `sizeof(arr) / sizeof(arr[0])` 在调用方算好。',
    ref: 'reference/c.md#c2',
    detect(ctx) {
      const out = [];
      const fnRe = /([A-Za-z_]\w*)\s*\(([^()]*)\)\s*\{/g;
      let m;
      while ((m = fnRe.exec(ctx.masked)) !== null) {
        const params = m[2];
        const names = new Set();
        for (const p of params.matchAll(/\b[A-Za-z_]\w*\s+([A-Za-z_]\w*)\s*\[\s*[^\]]*\]/g)) names.add(p[1]);
        for (const p of params.matchAll(/\b[A-Za-z_]\w*\s*\*+\s*(?:const\s+)?([A-Za-z_]\w*)/g)) names.add(p[1]);
        const tail = ctx.masked.slice(m.index);
        for (const name of names) {
          const sizeRe = new RegExp(`\\bsizeof\\s*\\(\\s*${name}\\s*\\)`, 'g');
          sizeRe.lastIndex = 0;
          const found = sizeRe.exec(tail);
          if (!found) continue;
          const at = m.index + found.index;
          const before = ctx.masked.slice(0, at);
          const line = before.split('\n').length;
          out.push({ line, col: 1, snippet: (ctx.lines[line - 1] || '').trim().slice(0, 200) });
        }
      }
      return out;
    },
  },
  {
    id: 'c-unsigned-wrap',
    listNo: 'C-3',
    lang: 'c',
    tier: 'heuristic',
    severity: 'error',
    title: '无符号回绕：`len - 1 < 10` 在 len 为 0 时永远为真',
    fix: '先判空再减：`if (len == 0 || len - 1 >= 10)`，或把比较改写成 `len < 11`。',
    ref: 'reference/c.md#c3',
    detect(ctx) {
      const out = [];
      const vars = new Set();
      for (const m of ctx.masked.matchAll(/\b(?:size_t|unsigned(?:\s+(?:int|long|short|char))?)\s+([A-Za-z_]\w*)\b/g)) {
        vars.add(m[1]);
      }
      for (const name of vars) {
        const re = new RegExp(`\\b${name}\\s*-\\s*\\d+\\s*(?:<=?|>=?|!=|==)|(?:<=?|>=?)\\s*${name}\\s*-\\s*\\d+`, 'g');
        for (const hit of hits(ctx, re)) {
          // 同一行前面已经判过 0（`len == 0 ||`、`!len`）时，这个减法是安全的。
          const prefix = (ctx.maskedLines[hit.line - 1] || '').slice(0, hit.col - 1);
          if (new RegExp(`\\b${name}\\s*(?:==|<=|!=|>)\\s*0\\b|!\\s*${name}\\b`).test(prefix)) continue;
          out.push(hit);
        }
      }
      return out;
    },
  },
  {
    id: 'c-return-local-address',
    listNo: 'C-4',
    lang: 'c',
    tier: 'heuristic',
    severity: 'error',
    title: '返回局部变量地址，或返回悬空的复合字面量',
    fix: '改成调用方传入缓冲区、返回 malloc 的内存（并写清谁释放），或把对象提升为 static（并说明重入问题）。',
    ref: 'reference/c.md#c4',
    detect(ctx) {
      const out = hits(ctx, /return\s*\(\s*[A-Za-z_][\w\s*]*\)\s*\{/);
      for (const hit of hits(ctx, /return\s*&\s*([A-Za-z_]\w*)\s*;/)) {
        const name = hit.match[1];
        const decl = new RegExp(`(?:^|[;{}])\\s*(?:static\\s+)?[A-Za-z_][\\w\\s*]*\\b${name}\\s*(?:=|;)`, 'm');
        const fileText = ctx.masked;
        const declMatch = decl.exec(fileText);
        if (declMatch && /\bstatic\b/.test(declMatch[0])) continue;
        if (declMatch && /\bstatic\b/.test(ctx.masked.slice(Math.max(0, declMatch.index - 40), declMatch.index + 40))) continue;
        out.push(hit);
      }

      // `return buf;` 返回局部数组：数组退化成指针，函数一返回指向的就是死内存。
      const arrays = new Set();
      for (const m of ctx.masked.matchAll(/\b([A-Za-z_]\w*)\s+([A-Za-z_]\w*)\s*\[[^\]]*\]\s*[;=]/g)) {
        const before = ctx.masked.slice(Math.max(0, m.index - 20), m.index);
        if (/\bstatic\b/.test(before)) continue;
        arrays.add(m[2]);
      }
      for (const name of arrays) {
        for (const hit of hits(ctx, new RegExp(`\\breturn\\s+${name}\\s*;`))) {
          out.push({ ...hit, snippet: `返回局部数组 ${name}（已退化为指针） :: ${hit.snippet}` });
        }
      }
      return out;
    },
  },
  {
    id: 'c-macro-double-eval',
    listNo: 'C-5',
    lang: 'c',
    tier: 'heuristic',
    severity: 'error',
    title: '宏参数多次求值：MAX(x++, 2) 让 x 自增两次',
    fix: '把宏换成 `static inline` 函数，或约束调用方只传无副作用表达式（并在宏名/注释里写明）。',
    ref: 'reference/c.md#c5',
    detect(ctx) {
      const out = [];
      for (const m of ctx.masked.matchAll(/^[ \t]*#[ \t]*define[ \t]+([A-Za-z_]\w*)\(([^)]*)\)[ \t]*(.*)$/gm)) {
        const params = m[2].split(',').map((s) => s.trim()).filter(Boolean);
        const body = m[3];
        const repeated = params.filter((p) => (body.match(new RegExp(`\\b${p}\\b`, 'g')) || []).length >= 2);
        if (!repeated.length) continue;
        const line = ctx.masked.slice(0, m.index).split('\n').length;
        out.push({
          line,
          col: 1,
          snippet: `参数 ${repeated.join(', ')} 在宏体里出现多次 :: ${(ctx.lines[line - 1] || '').trim().slice(0, 160)}`,
        });
      }
      return out;
    },
  },
  {
    id: 'c-signal-handler-shared',
    listNo: 'C-6',
    lang: 'c',
    tier: 'heuristic',
    severity: 'warning',
    title: '信号处理函数中访问普通共享变量：非 sig_atomic_t、非 volatile 时行为未定义',
    fix: '处理函数里只改 `volatile sig_atomic_t` 标志；把真正的逻辑放到主循环里。',
    ref: 'reference/c.md#c6',
    detect(ctx) {
      const handlers = new Set();
      for (const m of ctx.masked.matchAll(/\b(?:signal|sigaction)\s*\(\s*[^,]+,\s*([A-Za-z_]\w*)/g)) {
        if (m[1] !== 'SIG_IGN' && m[1] !== 'SIG_DFL') handlers.add(m[1]);
      }
      if (!handlers.size) return [];

      const globals = new Map();
      for (const m of ctx.masked.matchAll(/^(?!\s)(?:static\s+)?(?:volatile\s+)?([A-Za-z_]\w*)\s+([A-Za-z_]\w*)\s*(?:=|;)/gm)) {
        globals.set(m[2], m[0]);
      }

      const out = [];
      for (const handler of handlers) {
        const defRe = new RegExp(`\\bvoid\\s+${handler}\\s*\\([^)]*\\)\\s*\\{`);
        const def = defRe.exec(ctx.masked);
        if (!def) continue;
        const tail = ctx.masked.slice(def.index, def.index + 4000);
        for (const [name, decl] of globals) {
          if (/\bvolatile\b/.test(decl) && /\bsig_atomic_t\b/.test(decl)) continue;
          if (new RegExp(`\\b${name}\\s*(?:=|\\+\\+|--)`).test(tail)) {
            const line = ctx.masked.slice(0, def.index).split('\n').length;
            out.push({ line, col: 1, snippet: `处理函数 ${handler} 写入 ${name}（声明：${decl.trim()}）` });
            break;
          }
        }
      }
      return out;
    },
  },
  {
    id: 'c-stream-write-then-read',
    listNo: 'C-7',
    lang: 'c',
    tier: 'heuristic',
    severity: 'error',
    title: '文件流上输出后直接输入，没有 fflush / fseek',
    fix: '在切换方向前调用 `fflush(fp)`（写转读）或 `fseek(fp, 0, SEEK_...)`。',
    ref: 'reference/c.md#c7',
    detect(ctx) {
      const out = [];
      const re = /\b(?:f?printf|fputs|fputc|putc|fwrite|puts)\s*\(([\s\S]{0,4000}?)(?:f?scanf|fgets|getc|fgetc|fread)\s*\(/g;
      let m;
      while ((m = re.exec(ctx.masked)) !== null) {
        const between = m[1];
        if (/\bfflush\s*\(|\bfseek\s*\(|\brewind\s*\(/.test(between)) continue;
        const line = ctx.masked.slice(0, m.index).split('\n').length;
        out.push({ line, col: 1, snippet: (ctx.lines[line - 1] || '').trim().slice(0, 200) });
        if (out.length >= 3) break;
      }
      return out;
    },
  },
  {
    id: 'c-unsafe-string-fn',
    listNo: 'C-8',
    lang: 'c',
    tier: 'mechanical',
    severity: 'error',
    title: 'strcpy 与 \\0：多一个字节就是溢出',
    fix: '用带长度的 `snprintf` / `strlcpy` / `memcpy`，并显式保证结尾有 \\0 且目标容量足够。',
    ref: 'reference/c.md#c8',
    detect(ctx) {
      return hits(ctx, /\b(strcpy|strcat|sprintf|vsprintf|gets|stpcpy|wcscpy|wcscat)\s*\(/);
    },
  },
  {
    id: 'c-signed-overflow-ub',
    listNo: 'C-9',
    lang: 'c',
    tier: 'manual',
    severity: 'error',
    title: '有符号整数溢出是未定义行为，编译器可以优化掉你的检查',
    fix: '用 `__builtin_add_overflow` / 无符号运算 / 更宽的类型做检查，不要依赖 `if (a + b < a)`。',
    ref: 'reference/c.md#c9',
  },
  {
    id: 'c-sizeof-printf',
    listNo: 'C-10',
    lang: 'c',
    tier: 'mechanical',
    severity: 'error',
    title: 'sizeof 的返回类型是 size_t，用 %d 打印是未定义行为',
    fix: '用 `%zu`（C99 起）或把值转成 `(unsigned long)` 配 `%lu`；MSVC 用 `%Iu`。',
    ref: 'reference/c.md#c10',
    detect(ctx) {
      const out = [];
      for (let i = 0; i < ctx.maskedLines.length; i++) {
        const masked = ctx.maskedLines[i];
        if (!PRINTF.test(masked)) continue;
        if (!/\bsizeof\b/.test(masked)) continue;
        // 格式串在原文里，掩码已经把字符串糊掉了，所以这里读 ctx.lines。
        const raw = ctx.lines[i] || '';
        if (!/%[-+ #0]*\d*(?:\.\d+)?[diu]\b/.test(raw)) continue;
        out.push({ line: i + 1, col: 1, snippet: raw.trim().slice(0, 200) });
      }
      return out;
    },
  },
  {
    id: 'c-uninitialized-pointer',
    listNo: 'C-11',
    lang: 'c',
    tier: 'heuristic',
    severity: 'warning',
    title: '未初始化变量读取的是"不确定值"',
    fix: '声明时就初始化（指针写 NULL，结构体写 `{0}`）；不要指望编译器替你清零局部变量。',
    ref: 'reference/c.md#c11',
    detect(ctx) {
      const out = [];
      for (const hit of hits(ctx, /^\s*(?:struct\s+\w+|union\s+\w+|void|char)\s*\*+\s*([A-Za-z_]\w*)\s*;/)) {
        out.push(hit);
      }
      for (const hit of hits(ctx, /^\s*struct\s+\w+\s+([A-Za-z_]\w*)\s*;/)) out.push(hit);
      return out;
    },
  },
  {
    id: 'c-double-free',
    listNo: 'C-12',
    lang: 'c',
    tier: 'heuristic',
    severity: 'error',
    title: '双重释放与释放后使用',
    fix: 'free 之后立刻置 NULL：`free(p); p = NULL;`；所有权转移的函数用名字和注释写清楚。',
    ref: 'reference/c.md#c12',
    detect(ctx) {
      const out = [];
      const re = /\bfree\s*\(\s*([A-Za-z_]\w*)\s*\)/g;
      let m;
      while ((m = re.exec(ctx.masked)) !== null) {
        const name = m[1];
        const after = ctx.masked.slice(m.index + m[0].length);
        const head = after.slice(0, 160);
        if (new RegExp(`\\b${name}\\s*=\\s*(?:NULL|nullptr|0)\\s*;`).test(head)) continue;

        const again = new RegExp(`\\bfree\\s*\\(\\s*${name}\\s*\\)`).exec(after);
        const use = new RegExp(`\\b${name}\\s*(?:->|\\.|\\[)|\\*\\s*${name}\\b`).exec(after);
        const line = ctx.masked.slice(0, m.index).split('\n').length;
        if (again && (!use || again.index < use.index)) {
          const hitLine = ctx.masked.slice(0, m.index + m[0].length + again.index).split('\n').length;
          out.push({ line: hitLine, col: 1, snippet: `${name} 被释放两次 :: ${(ctx.lines[hitLine - 1] || '').trim().slice(0, 160)}` });
        } else if (use) {
          out.push({ line, col: 1, snippet: `${name} 释放后仍被使用 :: ${(ctx.lines[line - 1] || '').trim().slice(0, 160)}` });
        }
      }
      return out;
    },
  },
];
