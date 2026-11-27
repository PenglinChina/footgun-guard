import { mask } from './mask.js';

// The single context object every rule receives. Rules must read `masked` /
// `maskedLines` (comments and strings blanked) and may read `code` / `lines`
// only to render a snippet, never to decide a match.
export function makeContext({ file, lang, code }) {
  const masked = mask(code, lang);
  return {
    file,
    lang,
    code,
    masked,
    lines: code.split(/\r?\n/),
    maskedLines: masked.split(/\r?\n/),
  };
}

function toGlobal(re) {
  return re.flags.includes('g') ? new RegExp(re.source, re.flags) : new RegExp(re.source, re.flags + 'g');
}

// Line-by-line matches. Use this for a footgun that lives on one line.
export function hits(ctx, re, limit = Infinity) {
  const rx = toGlobal(re);
  const out = [];
  for (let i = 0; i < ctx.maskedLines.length && out.length < limit; i++) {
    const line = ctx.maskedLines[i];
    rx.lastIndex = 0;
    let m;
    while ((m = rx.exec(line)) !== null) {
      out.push({
        line: i + 1,
        col: m.index + 1,
        snippet: (ctx.lines[i] || '').trim().slice(0, 200),
        match: m,
      });
      if (m[0] === '') rx.lastIndex++;
      if (out.length >= limit) break;
    }
  }
  return out;
}

// Whole-text matches, for a footgun whose evidence spans lines (a declaration
// and its body). `line`/`col` point at the start of the match.
export function matches(ctx, re, limit = Infinity) {
  const rx = toGlobal(re);
  const out = [];
  let m;
  while ((m = rx.exec(ctx.masked)) !== null) {
    if (m[0] === '') {
      rx.lastIndex++;
      continue;
    }
    const before = ctx.masked.slice(0, m.index);
    const line = before.split('\n').length;
    const col = m.index - before.lastIndexOf('\n');
    out.push({
      line,
      col,
      snippet: (ctx.lines[line - 1] || '').trim().slice(0, 200),
      match: m,
    });
    if (out.length >= limit) break;
  }
  return out;
}

// 1-based line number for an absolute offset in the masked text.
export function lineOf(ctx, offset) {
  let line = 1;
  for (let i = 0; i < offset && i < ctx.masked.length; i++) {
    if (ctx.masked[i] === '\n') line++;
  }
  return line;
}
