import { readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { langOf } from './lang.js';
import { makeContext } from './context.js';

const SKIP_DIRS = new Set([
  'node_modules', '.git', '.svn', '.hg', 'dist', 'build', 'out', 'target',
  'bin', 'obj', 'vendor', '.venv', 'venv', '__pycache__', '.idea', '.vs',
  '.footgun-guard', 'coverage', '.next', '.nuxt',
]);

const MAX_BYTES = 2 * 1024 * 1024;
const MAX_PER_RULE = 20;

// 遍历时把两类"没扫成"的原因都带出来，别再静默吞掉：
//   errors  —— 目标/目录读不了，属于"有目标无法扫描"（退出码 1）；
//   skipped —— 文件被限流跳过（超限），报告但不改退出码。
// 静默跳过就是假绿：用户以为扫了，其实什么都没看。
export function walk(target, files = [], seen = new Set(), errors = [], skipped = []) {
  let st;
  try {
    st = statSync(target);
  } catch (err) {
    errors.push({ file: target, rule: null, message: `目标无法扫描：${err.code || err.message}` });
    return files;
  }
  if (st.isDirectory()) {
    const base = target.split(/[\\/]/).pop();
    if (SKIP_DIRS.has(base)) return files;

    // seen 记录已展开目录的真实路径：符号链接/junction 可以构成环，
    // 没有它 walk 会一直绕下去。真实路径解析失败时退回原路径，不影响正常遍历。
    let key;
    try {
      key = realpathSync(target);
    } catch {
      key = target;
    }
    if (seen.has(key)) return files;
    seen.add(key);

    let entries;
    try {
      entries = readdirSync(target, { withFileTypes: true });
    } catch (err) {
      errors.push({ file: target, rule: null, message: `目录无法读取：${err.code || err.message}` });
      return files;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      walk(join(target, entry.name), files, seen, errors, skipped);
    }
    return files;
  }
  if (st.isFile()) {
    if (!langOf(target)) return files;
    if (st.size > MAX_BYTES) {
      skipped.push({
        file: target,
        reason: 'too-large',
        message: `超过 ${Math.round(MAX_BYTES / 1024 / 1024)}MB，未扫描`,
      });
      return files;
    }
    files.push(target);
  }
  return files;
}

// 编码只认 BOM：有 BOM 的 UTF-16/UTF-8 必须按 BOM 读，否则文件"扫了却 0 发现"
// 是纯假绿。没有 BOM 的 UTF-16 仍会被当 UTF-8 读成乱码——这是已知边界
// （结果是漏报，不是误报），不在这里猜。
export function decodeText(buf) {
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return buf.subarray(3).toString('utf8');
  }
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(buf.subarray(2));
  }
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(buf.subarray(2));
  }
  return buf.toString('utf8');
}

// Runs every applicable rule over one file. A rule that throws is reported as
// an engine error instead of taking the whole scan (and the editor hook) down.
export function scanText({ file, lang, code, rules, displayFile }) {
  const ctx = makeContext({ file: displayFile || file, lang, code });
  const findings = [];
  const errors = [];
  const capped = new Set();
  const perRule = new Map();

  for (const rule of rules) {
    if (rule.tier === 'manual') continue;
    let raw;
    try {
      raw = rule.detect(ctx) || [];
    } catch (err) {
      errors.push({ file: displayFile || file, rule: rule.id, message: String(err && err.message) });
      continue;
    }
    for (const hit of raw) {
      const key = rule.id;
      const count = perRule.get(key) || 0;
      if (count >= MAX_PER_RULE) {
        // 截断本身可以接受（防止一次改动刷屏），但不能无声：记下来给 cli 报。
        capped.add(key);
        break;
      }
      perRule.set(key, count + 1);
      findings.push({
        rule: rule.id,
        listNo: rule.listNo,
        lang: rule.lang,
        tier: rule.tier,
        severity: rule.severity,
        title: rule.title,
        fix: rule.fix,
        ref: rule.ref,
        file: displayFile || file,
        line: hit.line,
        col: hit.col,
        snippet: hit.snippet,
      });
    }
  }

  return { findings, errors, capped: [...capped] };
}

export function scanTargets(targets, { rulesFor, cwd = process.cwd() } = {}) {
  const files = [];
  const errors = [];
  const skipped = [];
  const capped = new Set();
  for (const target of targets) {
    for (const f of walk(target, [], new Set(), errors, skipped)) {
      if (!files.includes(f)) files.push(f);
    }
  }

  const findings = [];
  const scanned = [];

  for (const file of files) {
    const lang = langOf(file);
    if (!lang) continue;
    let code;
    try {
      code = decodeText(readFileSync(file));
    } catch (err) {
      errors.push({ file, rule: null, message: `读取失败：${String(err && err.message)}` });
      continue;
    }
    scanned.push({ file, lang });
    const displayFile = relative(cwd, file) || file;
    const result = scanText({ file, lang, code, rules: rulesFor(lang), displayFile });
    findings.push(...result.findings);
    errors.push(...result.errors);
    for (const id of result.capped) capped.add(id);
  }

  findings.sort((a, b) => (a.file === b.file ? a.line - b.line || a.col - b.col : a.file < b.file ? -1 : 1));
  return { findings, errors, scanned, skipped, capped: [...capped] };
}
