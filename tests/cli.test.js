import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { readGuardList } from '../src/guardlist.js';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const CLI = join(ROOT, 'src', 'cli.js');
const BAD_C = join(ROOT, 'fixtures', 'c', 'bad.c');

function run(args, opts = {}) {
  const res = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', ...opts });
  return { code: res.status, stdout: res.stdout || '', stderr: res.stderr || '' };
}

// 一个最小工程：.footgun-guard/ 让 findProjectRoot 停在临时目录，不串到仓库配置。
function tempProject() {
  const dir = mkdtempSync(join(tmpdir(), 'fg-cli-'));
  mkdirSync(join(dir, '.footgun-guard'), { recursive: true });
  return dir;
}

test('detect exits 2 when it finds a footgun', () => {
  const { code, stdout } = run(['detect', BAD_C]);
  assert.equal(code, 2);
  assert.match(stdout, /strcpy|strcat|sprintf/);
  assert.match(stdout, /finding\(s\)/);
});

test('detect --json is machine readable and carries the honesty note', () => {
  const { stdout } = run(['detect', BAD_C, '--json']);
  const parsed = JSON.parse(stdout);
  assert.ok(Array.isArray(parsed.findings));
  assert.ok(parsed.findings.length > 0);
  assert.ok(parsed.manual >= 4, 'must report how many items it cannot check');
  for (const f of parsed.findings) {
    assert.ok(f.rule && f.file && f.line >= 1 && f.severity && f.title && f.fix);
  }
});

test('detect --sarif produces a valid 2.1.0 log', () => {
  const { stdout } = run(['detect', BAD_C, '--sarif']);
  const sarif = JSON.parse(stdout);
  assert.equal(sarif.version, '2.1.0');
  assert.equal(sarif.runs[0].tool.driver.name, 'FootgunGuard');
  assert.ok(sarif.runs[0].results.length > 0);
  assert.ok(sarif.runs[0].results[0].locations[0].physicalLocation.region.startLine >= 1);
});

test('detect --github emits workflow annotations', () => {
  const { stdout } = run(['detect', BAD_C, '--github']);
  assert.match(stdout, /^::(warning|error) file=/m);
});

test('detect --github escapes commas so the file property cannot truncate', () => {
  const dir = tempProject();
  const file = join(dir, 'a,b.c');
  writeFileSync(file, 'void f(void) { char a[4]; strcpy(a, "x"); }\n', 'utf8');
  try {
    const { stdout } = run(['detect', file, '--github']);
    assert.match(stdout, /file=[^,]*a%2Cb\.c,line=\d+/);
    assert.doesNotMatch(stdout, /a,b\.c,line=/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a clean fixture produces no findings and exit 0', () => {
  const { code, stdout } = run(['detect', join(ROOT, 'fixtures', 'c', 'good.c')]);
  assert.equal(code, 0, stdout);
});

test('list --manual names the items without a detector', () => {
  const { stdout } = run(['list', '--manual']);
  assert.match(stdout, /common-hallucinated-api/);
  assert.match(stdout, /rule\(s\)/);
});

test('explain prints the fix and says when a rule is manual', () => {
  const { stdout } = run(['explain', 'common-test-mirrors-impl']);
  assert.match(stdout, /仅人工判断|不会被自动检测/);
  const c = run(['explain', 'c-unsafe-string-fn']);
  assert.match(c.stdout, /C-8/);
});

test('hook reads the host payload and answers in Claude-shaped JSON', () => {
  const payload = JSON.stringify({ hook_event_name: 'PostToolUse', tool_input: { file_path: BAD_C } });
  const res = execFileSync(process.execPath, [CLI, 'hook'], { input: payload, encoding: 'utf8' });
  const parsed = JSON.parse(res);
  assert.equal(parsed.hookSpecificOutput.hookEventName, 'PostToolUse');
  assert.match(parsed.hookSpecificOutput.additionalContext, /FootgunGuard: \d+ footgun/);
  assert.match(parsed.hookSpecificOutput.additionalContext, /Fix these before calling the change done/);
});

test('hook stays silent and exits 0 on a clean file', () => {
  const payload = JSON.stringify({ hook_event_name: 'PostToolUse', tool_input: { file_path: join(ROOT, 'fixtures', 'c', 'good.c') } });
  const res = spawnSync(process.execPath, [CLI, 'hook'], { input: payload, encoding: 'utf8' });
  assert.equal(res.status, 0);
  assert.equal(res.stdout.trim(), '');
});

test('hook ignores non-source files without failing', () => {
  const payload = JSON.stringify({ hook_event_name: 'PostToolUse', tool_input: { file_path: join(ROOT, 'README.md') } });
  const res = spawnSync(process.execPath, [CLI, 'hook'], { input: payload, encoding: 'utf8' });
  assert.equal(res.status, 0);
  assert.equal(res.stdout.trim(), '');
});

test('doctor reports rule coverage against GuardList_cn.txt itself', () => {
  const gl = readGuardList('cn');
  const { stdout } = run(['doctor'], { cwd: ROOT });
  assert.match(stdout, /规则总数/);
  assert.match(stdout, new RegExp(`${gl.total} / GuardList ${gl.total}`));
  assert.match(stdout, new RegExp(`GuardList 覆盖\\s+${gl.total} / ${gl.total}`));
});

test('doctor marks optional wiring as INFO instead of a contradictory ok', () => {
  const { stdout } = run(['doctor'], { cwd: ROOT });
  assert.doesNotMatch(stdout, /ok\s+Claude Code hook\s+未接线/);
  assert.doesNotMatch(stdout, /ok\s+DSH 插件\s+未安装/);
  // 每行都必须带状态标签，防止回退到"硬编码 ok"
  for (const line of stdout.split('\n')) {
    if (!line.trim() || line.startsWith(' ')) continue;
    if (/^\d+ 项需要处理。|^全部通过。/.test(line)) continue;
    assert.match(line, /^(ok  |INFO|WARN|FAIL)/, `row without status tag: ${line}`);
  }
});

test('context prints the always-on directive block', () => {
  const { stdout } = run(['context']);
  assert.match(stdout, /FOOTGUN-GUARD ACTIVE/);
  assert.match(stdout, /幻觉 API/);
});

test('detect exits 1 when an explicitly named target cannot be scanned', () => {
  const dir = tempProject();
  try {
    const { code, stderr } = run(['detect', join(dir, 'missing.c')], { cwd: dir });
    assert.equal(code, 1, 'a target that does not exist must not look like a clean scan');
    assert.match(stderr, /目标无法扫描/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('detect reports files skipped as too large instead of silently ignoring them', () => {
  const dir = tempProject();
  try {
    // 2.1MB：超过 2MB 上限，必须被报告，而不是假装扫过。
    writeFileSync(join(dir, 'big.c'), 'int x;\n'.repeat(300_000), 'utf8');
    const { code, stdout, stderr } = run(['detect', 'big.c', '--json'], { cwd: dir });
    assert.equal(code, 0, stderr);
    const meta = JSON.parse(stdout);
    assert.ok(Array.isArray(meta.skipped) && meta.skipped.length >= 1);
    assert.equal(meta.skipped[0].reason, 'too-large');
    assert.match(stderr, /跳过/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a broken config is surfaced without hiding findings', () => {
  const dir = tempProject();
  try {
    writeFileSync(join(dir, '.footgun-guard', 'config.json'), '{oops', 'utf8');
    const { code, stdout, stderr } = run(['detect', BAD_C, '--json'], { cwd: dir });
    assert.equal(code, 2, 'findings must still drive the exit code');
    const meta = JSON.parse(stdout);
    assert.ok(meta.findings.length > 0, 'must still report findings');
    assert.match(meta.configError, /JSON/);
    assert.match(stderr, /配置无效/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a wrong-typed ignoreFiles no longer crashes detect or the hook', () => {
  const dir = tempProject();
  try {
    writeFileSync(join(dir, '.footgun-guard', 'config.json'), '{"ignoreFiles": "src"}', 'utf8');

    const detect = run(['detect', BAD_C], { cwd: dir });
    assert.equal(detect.code, 2, 'detect must still find the footgun, not crash');
    assert.match(detect.stderr, /配置无效/);

    const hook = run(['hook', '--file', BAD_C], { cwd: dir });
    assert.equal(hook.code, 0, 'the hook exits 0 even when the config is broken');
    assert.match(hook.stderr, /配置无效/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('detect reads UTF-16LE with a BOM instead of reporting a false clean', () => {
  const dir = tempProject();
  try {
    const body = '#include <string.h>\nvoid f(void) { char a[4]; strcpy(a, "x"); }\n';
    writeFileSync(
      join(dir, 'u16.c'),
      Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(body, 'utf16le')]),
    );
    const { code, stdout } = run(['detect', 'u16.c', '--json'], { cwd: dir });
    assert.equal(code, 2);
    assert.ok(JSON.parse(stdout).findings.some((f) => f.rule === 'c-unsafe-string-fn'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('detect reports per-rule truncation instead of hiding it', () => {
  const dir = tempProject();
  try {
    const lines = Array.from({ length: 25 }, (_, i) => `void f${i}(void) { char a[4]; strcpy(a, "x"); }`);
    writeFileSync(join(dir, 'many.c'), lines.join('\n') + '\n', 'utf8');
    const { code, stdout, stderr } = run(['detect', 'many.c', '--json'], { cwd: dir });
    assert.equal(code, 2);
    const meta = JSON.parse(stdout);
    const hits = meta.findings.filter((f) => f.rule === 'c-unsafe-string-fn');
    assert.equal(hits.length, 20, 'the cap still applies, it is just no longer silent');
    assert.deepEqual(meta.capped, ['c-unsafe-string-fn']);
    assert.match(stderr, /截断/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('hook reports a skipped oversize file instead of returning silence', () => {
  const dir = tempProject();
  try {
    const big = join(dir, 'big.c');
    writeFileSync(big, 'int x;\n'.repeat(300_000), 'utf8');
    const { code, stdout, stderr } = run(['hook', '--file', big], { cwd: dir });
    assert.equal(code, 0, 'the hook stays non-blocking');
    assert.equal(stdout.trim(), '', 'there are no findings to report');
    assert.match(stderr, /跳过/, 'skipping must not look like a clean scan');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
