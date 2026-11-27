import { lineOf } from '../engine/context.js';

// GuardList · Rust 6 条。
// 前 3 条由 rustc 的借用检查器在编译期强制，写成规则只会重复编译器已经说过的话，
// 因此是 manual；检测器只补 3 条编译期不管的运行时语义（自引用移动、RefCell、Drop 里 panic）。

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

// 从 from 起到当前块结束（最多 max 字符），借用不会活过外层的 `}`。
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

// 结构体字段：字段名后面一定有 `:`，泛型参数里的逗号不会误判成字段。
function fieldsOf(body) {
  const out = [];
  for (const m of body.matchAll(/([A-Za-z_]\w*)\s*:\s*([^,\n}]+)/g)) out.push({ name: m[1], type: m[2].trim() });
  return out;
}

export const rules = [
  {
    id: 'rust-use-of-moved-value',
    listNo: 'RUST-1',
    lang: 'rust',
    tier: 'manual',
    severity: 'error',
    title: 'value moved：所有权转移后继续使用原变量（rustc 编译期已拦截，无需规则）',
    fix: '编译器已强制，无需规则：rustc 直接报 `E0382 use of moved value`。确实要多处使用时用 `Clone`、`Rc<T>` / `Arc<T>`，或把参数改成 `&T`。',
    ref: 'reference/rust.md#rust1',
  },
  {
    id: 'rust-borrow-conflict',
    listNo: 'RUST-2',
    lang: 'rust',
    tier: 'manual',
    severity: 'error',
    title: '借用冲突：可变借用与不可变借用不能同时存在（rustc 编译期已拦截，无需规则）',
    fix: '编译器已强制，无需规则（E0502 / E0499）：缩小借用作用域、用 `split_at_mut` 拆开互斥区间，或把共享可变状态交给 `RefCell` / `Mutex` 并承担运行时成本。',
    ref: 'reference/rust.md#rust2',
  },
  {
    id: 'rust-lifetime-error',
    listNo: 'RUST-3',
    lang: 'rust',
    tier: 'manual',
    severity: 'error',
    title: '生命周期错误：引用不能比被引用的值活得更久（rustc 编译期已拦截，无需规则）',
    fix: '编译器已强制，无需规则（E0597 / E0106）：返回 owned 值代替借用、把生命周期参数写进结构体，或改用 `Rc` / `Arc` 共享所有权。',
    ref: 'reference/rust.md#rust3',
  },
  {
    id: 'rust-self-referential-struct',
    listNo: 'RUST-4',
    lang: 'rust',
    tier: 'heuristic',
    severity: 'warning',
    title: '自引用结构体：字段指向自身，结构体按值移动后引用失效（需要 Pin 才安全）',
    fix: '把自引用数据放到堆上并禁止移动：`Pin<Box<Self>>` + `PhantomPinned`，或干脆把两个字段拆成两个结构体。字段借用的是 arena 里其他节点时可以忽略本条。',
    ref: 'reference/rust.md#rust4',
    detect(ctx) {
      const { out, push } = collector();

      for (const m of ctx.masked.matchAll(/\bstruct\s+([A-Za-z_]\w*)\s*(?:<[^;{}]*>)?\s*(?:where\b[^{;]*)?\{/g)) {
        const name = m[1];
        const body = braceBody(ctx.masked, m.index + m[0].length - 1);
        if (!body) continue;

        const fields = fieldsOf(body.text);
        // 自己声明了 PhantomPinned（!Unpin）说明作者已知情，这个结构体不再报
        if (fields.some((f) => /\bPhantomPinned\b/.test(f.type))) continue;
        const selfRef = fields.filter((f) => {
          const t = f.type;
          if (new RegExp(`&\\s*'[A-Za-z_]\\w*\\s*(?:mut\\s+)?(?:Option\\s*<\\s*|\\[\\s*)?(?:${name}|Self)\\b`).test(t)) return true;
          if (new RegExp(`\\*\\s*(?:const|mut)\\s+(?:${name}|Self)\\b`).test(t)) return true;
          if (new RegExp(`\\b(?:NonNull|NonZero)\\s*<\\s*(?:${name}|Self)\\b`).test(t)) return true;
          if (new RegExp(`\\bPin\\s*<[^>]*\\b(?:${name}|Self)\\b`).test(t)) return true;
          return false;
        });
        if (!selfRef.length) continue;

        // 只有引用字段的节点（链表/arena 视图）不是这条 footgun，必须还有自有数据
        const owned = fields.some((f) => {
          const t = f.type;
          if (/^&|^\*/.test(t)) return false;
          if (/&'|\*const|\*mut|NonNull<|Pin<|PhantomData/.test(t)) return false;
          return true;
        });
        if (!owned) continue;

        const which = selfRef.map((f) => `${f.name}: ${f.type}`).join('、');
        push(at(ctx, body.start, `struct ${name} 疑似自引用（${which}）：按值移动后引用失效，需要 Pin + PhantomPinned`));
      }
      return out;
    },
  },
  {
    id: 'rust-refcell-double-borrow',
    listNo: 'RUST-5',
    lang: 'rust',
    tier: 'heuristic',
    severity: 'error',
    title: 'RefCell 借用重叠：同一个值上可变借用与另一借用同时存在，运行时 panic 而不是编译错误',
    fix: '把 `borrow_mut()` 缩到一条语句并立刻释放：`c.borrow_mut().push(x);`；确实需要长时间持有时用 `try_borrow_mut()` 并显式处理失败，或换成 `&mut` / `Cell`。',
    ref: 'reference/rust.md#rust5',
    detect(ctx) {
      const { out, push } = collector();
      const locals = new Set();
      const fields = new Set();
      for (const m of ctx.masked.matchAll(/\blet\s+(?:mut\s+)?([A-Za-z_]\w*)\s*(?::\s*[^=;]+)?=\s*[^;]*RefCell\s*::\s*new/g)) locals.add(m[1]);
      for (const m of ctx.masked.matchAll(/\blet\s+(?:mut\s+)?([A-Za-z_]\w*)\s*:\s*(?:[A-Za-z_]\w*\s*::\s*)*RefCell\s*</g)) locals.add(m[1]);
      // 参数和字段一样常见：`fn f(cell: &RefCell<u32>)`
      for (const m of ctx.masked.matchAll(/([A-Za-z_]\w*)\s*:\s*(?:&\s*(?:mut\s+)?)?(?:[A-Za-z_]\w*\s*::\s*)*RefCell\s*</g)) locals.add(m[1]);
      for (const m of ctx.masked.matchAll(/(?:^|\n)[ \t]*(?:pub(?:\([^)]*\))?\s+)?([A-Za-z_]\w*)\s*:\s*(?:[A-Za-z_]\w*\s*::\s*)*RefCell\s*</g)) fields.add(m[1]);
      if (!locals.size && !fields.size) return out;

      const uses = /\b([A-Za-z_]\w*)\s*\.\s*(?:([A-Za-z_]\w*)\s*\.\s*)?borrow(_mut)?\s*\(/g;
      let m;
      while ((m = uses.exec(ctx.masked)) !== null) {
        const receiver = m[1];
        const field = m[2];
        const kind = m[3] ? 'mut' : 'imm';
        let key;
        let target;
        if (field) {
          if (!fields.has(field)) continue;
          key = `${receiver}.${field}`;
          target = new RegExp(`\\b${receiver}\\s*\\.\\s*${field}\\s*\\.\\s*borrow(_mut)?\\s*\\(`, 'g');
        } else {
          if (!locals.has(receiver)) continue;
          key = receiver;
          target = new RegExp(`\\b${receiver}\\s*\\.\\s*borrow(_mut)?\\s*\\(`, 'g');
        }

        // 只有"绑定到变量"的守卫会跨越语句存活；临时守卫在分号处就释放了
        const lineStart = ctx.masked.lastIndexOf('\n', m.index) + 1;
        const bound = /let\s+(?:mut\s+)?([A-Za-z_]\w*)\s*=\s*$/.exec(ctx.masked.slice(lineStart, m.index));
        if (!bound || bound[1] === '_') continue;
        const start = m.index + m[0].length;
        const semi = ctx.masked.indexOf(';', start);
        const afterCall = ctx.masked.slice(start, semi === -1 ? start + 120 : semi);
        if (/^\s*[)\]]*\s*\.\s*[A-Za-z_]\w*\s*[({[]/.test(afterCall)) continue;

        const win = blockWindow(ctx.masked, start, 1200);
        const dropped = new RegExp(`\\bdrop\\s*\\(\\s*${bound[1]}\\s*\\)`).exec(win);
        const limit = dropped ? win.slice(0, dropped.index) : win;
        target.lastIndex = 0;
        const second = target.exec(limit);
        if (!second) continue;
        const secondKind = second[1] ? 'mut' : 'imm';
        if (kind === 'imm' && secondKind === 'imm') continue; // 多个不可变借用是允许的
        push(at(ctx, start + second.index, `${key} 第 ${lineOf(ctx, m.index)} 行的借用尚未结束，这里再 borrow${secondKind === 'mut' ? '_mut' : ''}() 会 panic（${secondKind === 'mut' ? 'BorrowMutError' : 'BorrowError'}）`));
      }
      return out;
    },
  },
  {
    id: 'rust-drop-panic',
    listNo: 'RUST-6',
    lang: 'rust',
    tier: 'heuristic',
    severity: 'error',
    title: 'Drop 里 panic：栈展开期间再 panic 会直接 abort 整个进程，catch_unwind 也兜不住',
    fix: 'Drop 里不要 panic：用 `if let Err(e) = ... { log::error!("{e}") }` 吞掉错误；需要释放的资源先 `Option::take` 取出来，在 Drop 之外处理。',
    ref: 'reference/rust.md#rust6',
    detect(ctx) {
      const { out, push } = collector();
      const tokens = [
        [/\bpanic!\s*[({]/g, 'panic!'],
        [/\.\s*unwrap\s*\(\s*\)/g, 'unwrap()'],
        [/\.\s*unwrap_err\s*\(\s*\)/g, 'unwrap_err()'],
        [/\.\s*expect\s*\(/g, 'expect()'],
        [/\bassert(?:_eq|_ne)?!\s*\(/g, 'assert!'],
        [/\bunreachable!\s*[({]/g, 'unreachable!'],
        [/\b(?:todo|unimplemented)!\s*[({]/g, 'todo!/unimplemented!'],
      ];
      for (const m of ctx.masked.matchAll(/\bimpl\s*(?:<[^;{}]*>\s*)?(?:[A-Za-z_][\w:]*\s*::\s*)?Drop\s+for\s+([A-Za-z_][\w:<>, ]*?)\s*(?:where\b[^{]*)?\{/g)) {
        const body = braceBody(ctx.masked, m.index + m[0].length - 1);
        if (!body) continue;
        const ty = m[1].trim();
        for (const [re, label] of tokens) {
          re.lastIndex = 0;
          const found = re.exec(body.text);
          if (found) push(at(ctx, body.start + found.index, `impl Drop for ${ty} 里出现 ${label}：栈展开期间再 panic 会 abort`));
        }
      }
      return out;
    },
  },
];
