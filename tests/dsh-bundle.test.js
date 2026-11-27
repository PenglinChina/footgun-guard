import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const BUNDLE = join(ROOT, 'hooks', 'dsh');
const BAD_C = join(ROOT, 'fixtures', 'c', 'bad.c');

// 每次 import 换一个 query，绕过 ESM 模块缓存——插件的引擎解析在模块加载时完成。
let seq = 0;
const load = (dir) => import(`${pathToFileURL(join(dir, 'index.js')).href}?v=${++seq}`);

function makeTempDir(name) {
  const dir = join(tmpdir(), `fg-${name}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

async function runPostExecute(plugin, file) {
  const handlers = {};
  plugin.apply({ on: (event, fn) => { handlers[event] = fn; } }, { cwd: ROOT });
  return handlers['tools/post-execute'](
    { name: 'edit', arguments: { file_path: file } },
    { isError: false, content: [], additionalContexts: [] },
    async () => ({ isError: false, content: [], additionalContexts: [] }),
  );
}

test('in the repo, the engine resolves to the bundled payload first', async () => {
  const plugin = await load(BUNDLE);
  const engine = plugin.resolveEngine();
  assert.equal(engine.ok, true);
  assert.equal(engine.source, 'payload');
  assert.ok(engine.path.includes('payload'), engine.path);
});

test('a bundle copied out on its own still finds and runs the engine', async () => {
  const dir = makeTempDir('bundle-alone');
  try {
    cpSync(BUNDLE, dir, { recursive: true });
    const plugin = await load(dir);
    assert.equal(plugin.resolveEngine().source, 'payload');
    const decision = await runPostExecute(plugin, BAD_C);
    assert.ok((decision.additionalContexts || []).length >= 1, '单独拷走的 bundle 必须仍能命中');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a bundle without payload and outside the repo reports failure and warns', async () => {
  const dir = makeTempDir('bundle-broken');
  try {
    // 只拷手写部分，不带 payload —— 正是"别人只拿了子目录"的情形
    for (const name of ['index.js', 'package.json', 'cordis.patch.yml', 'locale']) {
      if (existsSync(join(BUNDLE, name))) cpSync(join(BUNDLE, name), join(dir, name), { recursive: true });
    }

    const captured = [];
    const original = process.stderr.write;
    process.stderr.write = (chunk) => { captured.push(String(chunk)); return true; };
    let plugin;
    try {
      plugin = await load(dir);
    } finally {
      process.stderr.write = original;
    }

    assert.equal(plugin.resolveEngine().ok, false);
    assert.ok(
      captured.some((line) => line.includes('找不到检测器')),
      '找不到引擎时必须往 stderr 报错，不能静默',
    );

    // 并且真的什么都不做（而不是抛异常打断宿主）
    const decision = await runPostExecute(plugin, BAD_C);
    assert.deepEqual(decision.additionalContexts, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('$FOOTGUN_GUARD_BIN overrides the bundled engine', async () => {
  const dir = makeTempDir('bundle-env');
  const fake = join(dir, 'custom-cli.js');
  writeFileSync(fake, '// stub\n', 'utf8');
  const previous = process.env.FOOTGUN_GUARD_BIN;
  process.env.FOOTGUN_GUARD_BIN = fake;
  try {
    const plugin = await load(BUNDLE);
    const engine = plugin.resolveEngine();
    assert.equal(engine.source, '$FOOTGUN_GUARD_BIN');
    assert.equal(engine.path, fake);
  } finally {
    if (previous === undefined) delete process.env.FOOTGUN_GUARD_BIN;
    else process.env.FOOTGUN_GUARD_BIN = previous;
    rmSync(dir, { recursive: true, force: true });
  }
});
