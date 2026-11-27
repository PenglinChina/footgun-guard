import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mask } from '../src/engine/mask.js';
import { langOf } from '../src/engine/lang.js';
import { makeContext, hits, matches } from '../src/engine/context.js';
import { decodeText } from '../src/engine/scan.js';
import { isIgnoredFile, findProjectRoot, loadConfig } from '../src/config.js';

test('mask blanks comments and strings but keeps offsets and newlines', () => {
  const code = 'strcpy(a, b); // strcpy(c, d)\nchar *s = "strcpy(x, y)";\n';
  const masked = mask(code, 'c');
  assert.equal(masked.length, code.length);
  assert.match(masked, /strcpy\(a, b\);/);
  assert.doesNotMatch(masked, /strcpy\(c, d\)/);
  assert.doesNotMatch(masked, /strcpy\(x, y\)/);
  assert.equal(masked.split('\n').length, code.split('\n').length);
});

test('mask handles block comments across lines', () => {
  const code = '/*\nstrcpy(a,b);\n*/\nfree(p);\n';
  const masked = mask(code, 'cpp');
  assert.doesNotMatch(masked, /strcpy/);
  assert.match(masked, /free\(p\)/);
});

test('mask handles python triple-quoted blocks', () => {
  const code = '"""\ndef f(a=[]): pass\n"""\nx = 1\n';
  const masked = mask(code, 'python');
  assert.doesNotMatch(masked, /a=\[\]/);
  assert.match(masked, /x = 1/);
});

test('mask keeps js template literals from firing rules', () => {
  const code = 'const s = `sort()`; arr.sort();';
  const masked = mask(code, 'javascript');
  assert.equal((masked.match(/sort\(\)/g) || []).length, 1);
});

test('mask blanks js regex literals so their contents never fire rules', () => {
  // 回归：正则字面量里的 == / sort() 曾被当成真代码，导致规则文件自扫误报。
  const code = [
    'const a = /(?<![=!<>])(?:==|!=)(?!=)/;',
    'const b = /x/.test(s) ? 1 : 2;',
    'const c = total / count;',
    'if (x == 1) {}',
  ].join('\n');
  const masked = mask(code, 'javascript');
  assert.equal((masked.match(/==/g) || []).length, 1, 'only the real == on the last line survives');
  assert.match(masked, /total \/ count/, 'division must not be masked');
});

test('mask treats /==/ as a regex but /= as division assignment', () => {
  // 回归：/==/ 曾因"以 = 开头"被当成 /= 除法赋值，随后行内收尾的 / 被当成
  // 正则开头，把后半行糊掉——既误报又把真发现藏起来。
  const masked = mask('assert.equal((m.match(/==/g) || []).length, 1);\nx /= 2;\nif (a == b) {}', 'javascript');
  const [first, second, third] = masked.split('\n');
  assert.doesNotMatch(first, /==/, '正则字面量里的 == 必须被掩码');
  assert.match(second, /^x \/= 2;$/, '除法赋值不能被当成正则');
  assert.match(third, /if \(a == b\)/, '真正的宽松相等必须保留');
});

test('mask does not treat division after an identifier as a regex', () => {
  const masked = mask('const r = a / b / c;', 'javascript');
  assert.equal(masked, 'const r = a / b / c;');
});

test('langOf maps extensions and rejects unknown ones', () => {
  assert.equal(langOf('a/b/x.c'), 'c');
  assert.equal(langOf('a/b/x.hpp'), 'cpp');
  assert.equal(langOf('x.cs'), 'csharp');
  assert.equal(langOf('x.tsx'), 'javascript');
  assert.equal(langOf('x.mts'), 'javascript');
  assert.equal(langOf('x.cts'), 'javascript');
  assert.equal(langOf('x.py'), 'python');
  assert.equal(langOf('x.go'), 'go');
  assert.equal(langOf('x.rs'), 'rust');
  assert.equal(langOf('README.md'), null);
});

test('hits reports 1-based line and column on masked text', () => {
  const ctx = makeContext({ file: 't.c', lang: 'c', code: '/* strcpy */\n  strcpy(a, b);\n' });
  const found = hits(ctx, /strcpy\s*\(/);
  assert.equal(found.length, 1);
  assert.equal(found[0].line, 2);
  assert.equal(found[0].col, 3);
});

test('matches spans lines and reports the start line', () => {
  const ctx = makeContext({ file: 't.c', lang: 'c', code: 'void f(void) {\n  int x;\n  return &x;\n}\n' });
  const found = matches(ctx, /int x;[\s\S]*?return &x;/);
  assert.equal(found.length, 1);
  assert.equal(found[0].line, 2);
});

test('config ignores honour simple globs', () => {
  const config = { root: 'F:/proj', ignoreFiles: ['**/generated/**', 'tests/*.py'] };
  assert.equal(isIgnoredFile(config, 'F:/proj/src/generated/a.js'), true);
  assert.equal(isIgnoredFile(config, 'F:/proj/tests/x.py'), true);
  assert.equal(isIgnoredFile(config, 'F:/proj/src/x.py'), false);
});

test('findProjectRoot returns a directory that exists', () => {
  const root = findProjectRoot(process.cwd());
  assert.equal(typeof root, 'string');
  assert.ok(root.length > 0);
});

test('mask blanks java text blocks so their contents never fire rules', () => {
  const code = [
    'class A {',
    '  String s = """',
    '    strcpy(a, b); if (x == y) {}',
    '    """;',
    '  int n = 1;',
    '}',
  ].join('\n');
  const masked = mask(code, 'java');
  assert.equal(masked.length, code.length, 'offsets must stay identical');
  assert.doesNotMatch(masked, /strcpy/);
  assert.doesNotMatch(masked, /x == y/);
  assert.match(masked, /int n = 1;/, 'code after the closing delimiter must survive');
});

test('mask still blanks ordinary java strings and comments', () => {
  const masked = mask('String s = "strcpy(a)"; // strcpy(b)\nint x = 1;\n', 'java');
  assert.doesNotMatch(masked, /strcpy/);
  assert.match(masked, /int x = 1;/);
});

test('decodeText reads BOM-tagged UTF-16 and strips a UTF-8 BOM', () => {
  const text = 'int x = 1;\n';
  const le = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]);
  assert.equal(decodeText(le), text);
  const be = Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(text, 'utf16le').swap16()]);
  assert.equal(decodeText(be), text);
  const utf8Bom = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(text, 'utf8')]);
  assert.equal(decodeText(utf8Bom), text);
  assert.equal(decodeText(Buffer.from(text, 'utf8')), text, 'no BOM means plain utf8');
});

test('isIgnoredFile treats a wrong-typed ignoreFiles as "ignore nothing"', () => {
  assert.equal(isIgnoredFile({ root: 'F:/proj', ignoreFiles: 'src' }, 'F:/proj/src/x.py'), false);
});

test('loadConfig reports malformed JSON instead of throwing', () => {
  const dir = mkdtempSync(join(tmpdir(), 'fg-cfg-json-'));
  try {
    mkdirSync(join(dir, '.footgun-guard'), { recursive: true });
    writeFileSync(join(dir, '.footgun-guard', 'config.json'), '{oops', 'utf8');
    const config = loadConfig(dir);
    assert.match(config.configError, /JSON/);
    assert.deepEqual(config.ignoreFiles, []);
    assert.deepEqual(config.ignoreRules, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('loadConfig reports wrong field types and falls back to defaults', () => {
  const dir = mkdtempSync(join(tmpdir(), 'fg-cfg-type-'));
  try {
    mkdirSync(join(dir, '.footgun-guard'), { recursive: true });
    writeFileSync(join(dir, '.footgun-guard', 'config.json'), '{"ignoreFiles": "src"}', 'utf8');
    const config = loadConfig(dir);
    assert.match(config.configError, /ignoreFiles/);
    assert.deepEqual(config.ignoreFiles, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('loadConfig accepts a valid config', () => {
  const dir = mkdtempSync(join(tmpdir(), 'fg-cfg-ok-'));
  try {
    mkdirSync(join(dir, '.footgun-guard'), { recursive: true });
    writeFileSync(
      join(dir, '.footgun-guard', 'config.json'),
      JSON.stringify({
        ignoreFiles: ['build/**'],
        ignoreRules: ['c-unsafe-string-fn'],
        severity: { 'c-unsafe-string-fn': 'warning' },
      }),
      'utf8',
    );
    const config = loadConfig(dir);
    assert.equal(config.configError, undefined);
    assert.deepEqual(config.ignoreFiles, ['build/**']);
    assert.deepEqual(config.ignoreRules, ['c-unsafe-string-fn']);
    assert.equal(config.severity['c-unsafe-string-fn'], 'warning');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
