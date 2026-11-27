import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const BUILD = join(ROOT, 'scripts', 'build.mjs');
const SKILL = (dir) => join(ROOT, dir, 'skills', 'footgun-guard');

// 与 scripts/build.mjs 的 PROVIDERS 表一致；改表必须同时改这里（测试就是防这个的）。
const PROVIDERS = [
  '.claude', '.cursor', '.dsh', '.agents', '.github', '.gemini', '.kiro', '.opencode',
  '.pi', '.omp', '.qoder', '.trae', '.trae-cn', '.rovodev', '.vibe', '.veto',
  '.grok', '.agent', '.hermes', '.devin',
];

const run = (args) => spawnSync(process.execPath, args, { cwd: ROOT, encoding: 'utf8' });

test('build regenerates every provider dir and --check then passes', () => {
  const build = run([BUILD]);
  assert.equal(build.status, 0, build.stderr);
  const check = run([BUILD, '--check']);
  assert.equal(check.status, 0, check.stderr || check.stdout);
});

test('every provider ships SKILL.md, reference/ and a runnable engine', () => {
  for (const dir of PROVIDERS) {
    const base = SKILL(dir);
    assert.ok(existsSync(join(base, 'SKILL.md')), `${dir}: missing SKILL.md`);
    assert.ok(existsSync(join(base, 'reference', 'common.md')), `${dir}: missing reference/common.md`);
    assert.ok(existsSync(join(base, 'scripts', 'cli.js')), `${dir}: missing scripts/cli.js`);
    assert.ok(existsSync(join(base, 'scripts', 'package.json')), `${dir}: scripts need their own package.json for ESM`);
  }
});

test('rendered SKILL.md has no placeholders and valid frontmatter', () => {
  for (const dir of PROVIDERS) {
    const text = readFileSync(join(SKILL(dir), 'SKILL.md'), 'utf8');
    assert.doesNotMatch(text, /\{\{[a-z-]+\}\}/, `${dir}: unrendered placeholder`);
    assert.match(text, /^---\nname: footgun-guard\ndescription: >\n/, `${dir}: frontmatter shape`);
    assert.match(text, new RegExp(`${dir}/skills/footgun-guard/scripts/cli\\.js`), `${dir}: cli path must be provider-relative`);
    // 生成物必须能被识别为生成物，避免有人手改
    assert.match(text, /生成文件，请勿手改/);
  }
});

test('provider frontmatter only carries keys that provider accepts', () => {
  const claude = readFileSync(join(SKILL('.claude'), 'SKILL.md'), 'utf8').split('---')[1];
  assert.match(claude, /user-invocable: true/);
  assert.match(claude, /license: MIT/);

  // Codex 校验器拒绝未知顶层键，所以 .agents 只留 name/description
  const agents = readFileSync(join(SKILL('.agents'), 'SKILL.md'), 'utf8').split('---')[1];
  assert.doesNotMatch(agents, /user-invocable/);
  assert.doesNotMatch(agents, /license:/);
});

test('the copied engine runs on its own and keeps exit codes', () => {
  const cli = join(SKILL('.dsh'), 'scripts', 'cli.js');
  const bad = run([cli, 'detect', join(ROOT, 'fixtures', 'c', 'bad.c'), '--json']);
  assert.equal(bad.status, 2, 'findings must still mean exit code 2 from the copied engine');
  assert.ok(JSON.parse(bad.stdout).findings.length > 0);

  const clean = run([cli, 'detect', join(ROOT, 'fixtures', 'c', 'good.c')]);
  assert.equal(clean.status, 0);
});

test('--check fails on drift and passes again once regenerated', () => {
  const file = join(SKILL('.grok'), 'SKILL.md');
  const original = readFileSync(file, 'utf8');
  try {
    writeFileSync(file, `${original}\n<!-- 手改的漂移 -->\n`, 'utf8');
    const drifted = run([BUILD, '--check']);
    assert.equal(drifted.status, 1, 'drift must fail the check');
    assert.match(drifted.stderr, /stale/);
  } finally {
    writeFileSync(file, original, 'utf8');
  }
  assert.equal(run([BUILD, '--check']).status, 0);
});

test('package.json is private so an accidental publish cannot leak it', () => {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.private, true);
});
