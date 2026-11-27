// Comment/string masking.
//
// Every rule runs against the masked text, never the raw text, so a footgun
// named in a comment or a code sample inside a string does not fire. Masking
// replaces the masked characters with spaces and keeps newlines, so byte
// offsets, line numbers and columns stay identical to the original.
//
// Deliberate limits, documented because they cause false negatives:
// - Single-quoted literals are left unmasked in C, C++, Java, C#, Go and Rust.
//   They are one character wide there, and masking them would misread C++
//   digit separators (`1'000`) and Rust lifetimes (`&'a T`) as string starts.
// - Rust raw strings (`r#"..."#`) and nested block comments are not modelled.
// - JS template literals are masked whole, including their `${}` expressions.

const C_LIKE = {
  line: ['//'],
  block: [['/*', '*/']],
  strings: [{ q: '"', esc: '\\' }],
};

// Java 的 text block（`"""`）必须排在普通字符串前面：它同样以 `"` 开头，
// 先匹配单字符定界符会把整段内容当代码扫（JAVA-2 曾在 text block 内容上误报）。
// text block 跨行，按下一个 `"""` 收尾；收尾之后同一行的代码照常暴露。
const JAVA = {
  line: ['//'],
  block: [['/*', '*/']],
  strings: [{ q: '"""', multiline: true }, { q: '"', esc: '\\' }],
};

const SPEC = {
  c: C_LIKE,
  cpp: C_LIKE,
  java: JAVA,
  csharp: {
    line: ['//'],
    block: [['/*', '*/']],
    strings: [{ q: '"', esc: '\\', verbatim: '@' }],
  },
  javascript: {
    line: ['//'],
    block: [['/*', '*/']],
    regex: true,
    strings: [
      { q: '"', esc: '\\' },
      { q: "'", esc: '\\' },
      { q: '`', esc: '\\', multiline: true },
    ],
  },
  go: {
    line: ['//'],
    block: [['/*', '*/']],
    strings: [
      { q: '"', esc: '\\' },
      { q: '`', multiline: true, raw: true },
    ],
  },
  rust: C_LIKE,
  python: {
    line: ['#'],
    block: [
      ['"""', '"""'],
      ["'''", "'''"],
    ],
    strings: [
      { q: '"', esc: '\\' },
      { q: "'", esc: '\\' },
    ],
  },
};

const REGEX_PREFIX_CHARS = /[([{,;:!&|?+\-*%^~<>=]/;
const REGEX_KEYWORDS = new Set([
  'return', 'typeof', 'case', 'in', 'of', 'new', 'delete', 'void',
  'instanceof', 'do', 'else', 'yield', 'await',
]);

// 判断一个 `/` 是正则字面量的开始还是除号。规则很朴素但够用：前一个非空白
// 字符是运算符/开括号，或前一个词是关键字时，`/` 开始一个正则；否则（前一个
// 字符是标识符、数字、`)`、`]`）当成除号。判错的代价是漏报，不是误报。
function startsRegex(code, i) {
  let j = i - 1;
  while (j >= 0 && /\s/.test(code[j])) j--;
  if (j < 0) return true;
  const prev = code[j];
  if (REGEX_PREFIX_CHARS.test(prev)) return true;
  if (/[A-Za-z_$]/.test(prev)) {
    let k = j;
    while (k >= 0 && /[\w$]/.test(code[k])) k--;
    return REGEX_KEYWORDS.has(code.slice(k + 1, j + 1));
  }
  return false;
}

function maskRegex(code, out, start) {
  const len = code.length;
  let j = start + 1;
  let inClass = false;
  while (j < len) {
    const c = code[j];
    if (c === '\\') {
      j += 2;
      continue;
    }
    if (c === '\n') break;
    if (c === '[') inClass = true;
    else if (c === ']') inClass = false;
    else if (c === '/' && !inClass) {
      j++;
      break;
    }
    j++;
  }
  while (j < len && /[a-z]/i.test(code[j])) j++;
  for (let k = start; k < j && k < len; k++) out[k] = ' ';
  return j;
}

export function mask(code, lang) {
  const spec = SPEC[lang] || C_LIKE;
  const out = code.split('');
  const len = code.length;
  let i = 0;

  const blank = (from, to) => {
    const end = Math.min(to, len);
    for (let k = from; k < end; k++) {
      if (out[k] !== '\n' && out[k] !== '\r') out[k] = ' ';
    }
  };

  while (i < len) {
    const lineMarker = spec.line.find((m) => code.startsWith(m, i));
    if (lineMarker) {
      const end = code.indexOf('\n', i);
      const stop = end === -1 ? len : end;
      blank(i, stop);
      i = stop;
      continue;
    }

    const blockMarker = spec.block.find(([open]) => code.startsWith(open, i));
    if (blockMarker) {
      const [open, close] = blockMarker;
      const found = code.indexOf(close, i + open.length);
      const stop = found === -1 ? len : found + close.length;
      blank(i, stop);
      i = stop;
      continue;
    }

    // `/=` 是除法赋值，不能当正则开头；但 `/==/` 这种以 = 开头的正则要认出来，
    // 所以只在"= 后面不是另一个 ="时才算除法赋值。判成正则的代价是漏报，
    // 判成除法赋值会把行内收尾的 `/` 误当正则开头、糊掉后半行——更糟。
    const divideByAssign = code[i + 1] === '=' && code[i + 2] !== '=';
    if (
      spec.regex &&
      code[i] === '/' &&
      code[i + 1] !== '/' &&
      code[i + 1] !== '*' &&
      !divideByAssign &&
      startsRegex(code, i)
    ) {
      i = maskRegex(code, out, i);
      continue;
    }

    const stringSpec = spec.strings.find((st) => code.startsWith(st.q, i));
    if (stringSpec) {
      const q = stringSpec.q;
      const verbatim = stringSpec.verbatim && i > 0 && code[i - 1] === stringSpec.verbatim;
      let j = i + q.length;
      while (j < len) {
        const c = code[j];
        if (stringSpec.raw) {
          if (code.startsWith(q, j)) {
            j += q.length;
            break;
          }
          if (!stringSpec.multiline && c === '\n') break;
        } else if (verbatim) {
          if (code.startsWith(q, j)) {
            if (code.startsWith(q, j + q.length)) {
              j += q.length * 2;
              continue;
            }
            j += q.length;
            break;
          }
        } else if (stringSpec.esc && c === stringSpec.esc) {
          j += 2;
          continue;
        } else if (code.startsWith(q, j)) {
          j += q.length;
          break;
        } else if (!stringSpec.multiline && (c === '\n' || c === '\r')) {
          break;
        }
        j++;
      }
      blank(i, j);
      i = j;
      continue;
    }

    i++;
  }

  return out.join('');
}
