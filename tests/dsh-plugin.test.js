import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { apply } from '../hooks/dsh/index.js';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const BAD_C = join(ROOT, 'fixtures', 'c', 'bad.c');
const GOOD_C = join(ROOT, 'fixtures', 'c', 'good.c');

// 用假的 ctx 验证 DSH 插件的契约：只注册事件、不改工具结果、不抛异常。
function harness(config = {}) {
  const handlers = {};
  const ctx = { on(event, fn) { handlers[event] = fn; } };
  apply(ctx, { cwd: ROOT, ...config });
  return handlers;
}

const exec = (name, file) => ({ name, arguments: { file_path: file } });
const okResult = { isError: false, content: [], additionalContexts: [] };
const next = async () => okResult;

test('plugin registers a non-blocking post-execute observer', () => {
  const handlers = harness();
  assert.equal(typeof handlers['tools/post-execute'], 'function');
  assert.equal(handlers['tools/pre-execute'], undefined, 'the gate must stay off by default');
});

test('post-execute appends findings as additionalContexts after delegating', async () => {
  const handlers = harness();
  let delegated = false;
  const decision = await handlers['tools/post-execute'](exec('edit', BAD_C), okResult, async () => {
    delegated = true;
    return okResult;
  });
  assert.equal(delegated, true, 'must call next() first, never short-circuit');
  assert.ok(Array.isArray(decision.additionalContexts));
  assert.equal(decision.additionalContexts.length, 1);
  const text = decision.additionalContexts[0].content[0].text;
  assert.match(text, /FootgunGuard: \d+ footgun/);
});

test('post-execute leaves the result untouched on a clean file', async () => {
  const handlers = harness();
  const decision = await handlers['tools/post-execute'](exec('edit', GOOD_C), okResult, next);
  assert.deepEqual(decision, okResult);
});

test('non-mutating tools are ignored', async () => {
  const handlers = harness();
  const decision = await handlers['tools/post-execute'](exec('read', BAD_C), okResult, next);
  assert.deepEqual(decision, okResult);
});

test('failed tool calls are ignored', async () => {
  const handlers = harness();
  const failed = { isError: true, content: [] };
  const decision = await handlers['tools/post-execute'](exec('edit', BAD_C), failed, async () => failed);
  assert.deepEqual(decision, failed);
});

test('the gate is opt-in and only registered when configured', () => {
  const handlers = harness({ gate: true });
  assert.equal(typeof handlers['tools/pre-execute'], 'function');
});

test('the gate denies a write whose target has error-severity findings', async () => {
  const handlers = harness({ gate: true });
  const decision = await handlers['tools/pre-execute'](exec('write', BAD_C), async () => ({ kind: 'allow' }));
  assert.equal(decision.kind, 'deny');
  assert.match(decision.reason, /FootgunGuard blocked this write/);
  assert.equal(decision.info.code, 'FOOTGUN_BLOCKED');
});

test('the gate allows a clean file through to the next listener', async () => {
  const handlers = harness({ gate: true });
  const decision = await handlers['tools/pre-execute'](exec('write', GOOD_C), async () => ({ kind: 'allow' }));
  assert.deepEqual(decision, { kind: 'allow' });
});

test('the gate ignores non-mutating tools', async () => {
  const handlers = harness({ gate: true });
  const decision = await handlers['tools/pre-execute'](exec('read', BAD_C), async () => ({ kind: 'allow' }));
  assert.deepEqual(decision, { kind: 'allow' });
});

test('the gate reports an oversize file it could not check instead of silently allowing', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fg-gate-big-'));
  try {
    const big = join(dir, 'big.c');
    writeFileSync(big, 'int x;\n'.repeat(300_000), 'utf8');
    const handlers = harness({ gate: true });
    const captured = [];
    const original = process.stderr.write;
    process.stderr.write = (chunk) => {
      captured.push(String(chunk));
      return true;
    };
    let decision;
    try {
      decision = await handlers['tools/pre-execute'](exec('write', big), async () => ({ kind: 'allow' }));
    } finally {
      process.stderr.write = original;
    }
    assert.deepEqual(decision, { kind: 'allow' });
    assert.ok(
      captured.some((line) => line.includes('跳过')),
      'the gate must say it skipped the file instead of pretending it was checked',
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a crashing engine surfaces a warning instead of a silent no-op', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fg-crash-'));
  try {
    const fake = join(dir, 'cli.js');
    writeFileSync(fake, 'process.stderr.write("boom"); process.exit(1);\n', 'utf8');
    const previous = process.env.FOOTGUN_GUARD_BIN;
    process.env.FOOTGUN_GUARD_BIN = fake;
    try {
      // 换 query 绕过 ESM 缓存：引擎解析发生在模块加载时。
      const plugin = await import(`${pathToFileURL(join(ROOT, 'hooks', 'dsh', 'index.js')).href}?crash=1`);
      const handlers = {};
      plugin.apply({ on: (event, fn) => { handlers[event] = fn; } }, { cwd: ROOT });
      const decision = await handlers['tools/post-execute'](
        exec('edit', BAD_C),
        okResult,
        async () => okResult,
      );
      assert.ok((decision.additionalContexts || []).length >= 1, 'a broken engine must not vanish');
      assert.match(decision.additionalContexts[0].content[0].text, /扫描失败/);
    } finally {
      if (previous === undefined) delete process.env.FOOTGUN_GUARD_BIN;
      else process.env.FOOTGUN_GUARD_BIN = previous;
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
