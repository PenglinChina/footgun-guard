// 把 skill/ 与 src/ 生成为各宿主的技能目录（Impeccable 同款分发结构）。
//
//   node scripts/build.mjs            写入所有宿主目录
//   node scripts/build.mjs --check    只校验磁盘与源是否一致（CI/测试用，漂移则退出 1）
//
// 每个宿主目录的形状固定为：
//   <configDir>/skills/footgun-guard/SKILL.md        渲染后的技能说明
//   <configDir>/skills/footgun-guard/reference/*.md  各语言条目与 playbook
//   <configDir>/skills/footgun-guard/scripts/…       检测器（复制自 src/，自包含）
//
// 生成物是分发产物，不是手写面：改规则改 src/、改技能文本改 skill/，然后重跑本脚本。

import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readGuardList } from '../src/guardlist.js';
import { manualRules } from '../src/registry.js';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const SKILL_NAME = 'footgun-guard';
const CHECK = process.argv.includes('--check');

// 计数从 GuardList.txt 与注册表现算，不在这里写死。
const GL = readGuardList();
const VARS = {
  rules: String(GL.total),
  manual: String(manualRules().length),
};

// configDir 与 Impeccable 的 provider 表一致：<configDir>/skills/<name>/SKILL.md。
// frontmatter 只输出该宿主允许的键——Codex 的校验器会拒绝未知顶层键。
// Muse（workspace/）不在列：它只支持用户级安装，且没有可生成的仓库内布局。
const PROVIDERS = [
  { id: 'claude-code', configDir: '.claude', displayName: 'Claude Code', frontmatter: ['user-invocable', 'license'] },
  { id: 'cursor', configDir: '.cursor', displayName: 'Cursor', frontmatter: ['license'] },
  { id: 'dsh', configDir: '.dsh', displayName: 'DeepSeek Harness', frontmatter: ['user-invocable', 'license'] },
  { id: 'agents', configDir: '.agents', displayName: 'Codex Repo Skills', frontmatter: [] },
  { id: 'github', configDir: '.github', displayName: 'GitHub Copilot', frontmatter: ['user-invocable', 'license'] },
  { id: 'gemini', configDir: '.gemini', displayName: 'Gemini', frontmatter: ['license'] },
  { id: 'kiro', configDir: '.kiro', displayName: 'Kiro', frontmatter: ['license'] },
  { id: 'opencode', configDir: '.opencode', displayName: 'OpenCode', frontmatter: ['license'] },
  { id: 'pi', configDir: '.pi', displayName: 'Pi', frontmatter: ['license'] },
  { id: 'omp', configDir: '.omp', displayName: 'Oh My Pi', frontmatter: ['license'] },
  { id: 'qoder', configDir: '.qoder', displayName: 'Qoder', frontmatter: ['license'] },
  { id: 'trae', configDir: '.trae', displayName: 'Trae', frontmatter: ['license'] },
  { id: 'trae-cn', configDir: '.trae-cn', displayName: 'Trae China', frontmatter: ['license'] },
  { id: 'rovo-dev', configDir: '.rovodev', displayName: 'Rovo Dev', frontmatter: ['license'] },
  { id: 'vibe', configDir: '.vibe', displayName: 'Mistral Vibe', frontmatter: ['license'] },
  { id: 'veto', configDir: '.veto', displayName: 'Veto', frontmatter: ['license'] },
  { id: 'grok', configDir: '.grok', displayName: 'Grok Build', frontmatter: ['license'] },
  { id: 'antigravity', configDir: '.agent', displayName: 'Antigravity', frontmatter: ['license'] },
  { id: 'hermes', configDir: '.hermes', displayName: 'Hermes Agent', frontmatter: ['license'] },
  { id: 'devin', configDir: '.devin', displayName: 'Devin', frontmatter: ['license'] },
];

const GENERATED_NOTE =
  '\n---\n\n<!-- 生成文件，请勿手改：源在 skill/SKILL.md，改完跑 node scripts/build.mjs -->\n';

function splitFrontmatter(text) {
  // 容错：Windows 上编辑过的文件可能带 UTF-8 BOM，让 `^---` 匹配不到。
  const clean = text.replace(/^\uFEFF/, '');
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(clean);
  if (!m) throw new Error('SKILL.md 缺少 YAML frontmatter');
  return { frontmatter: m[1], body: clean.slice(m[0].length) };
}

// frontmatter 原样保留（折叠标量 `>` 之类不能重新拼），只增删本脚本管理的键：
// license / user-invocable 由 provider 表决定，其余一行不动。
const MANAGED_KEYS = /^(?:license|user-invocable|argument-hint)\s*:/;

function renderSkill(source, provider) {
  const { frontmatter, body } = splitFrontmatter(source);
  const kept = frontmatter.split(/\r?\n/).filter((line) => !MANAGED_KEYS.test(line.trim()));
  if (!kept.some((line) => /^name\s*:/.test(line)) || !kept.some((line) => /^description\s*:/.test(line))) {
    throw new Error('SKILL.md 的 frontmatter 必须含 name 与 description');
  }

  const extras = [];
  if (provider.frontmatter.includes('user-invocable')) extras.push('user-invocable: true');
  if (provider.frontmatter.includes('license')) extras.push('license: MIT');

  const skillPath = `${provider.configDir}/skills/${SKILL_NAME}`;
  const rendered = [
    '---',
    ...kept,
    ...extras,
    '---',
    '',
    body.trim().replaceAll('{{cli}}', `node ${skillPath}/scripts/cli.js`),
    GENERATED_NOTE,
  ]
    .join('\n')
    .replace(/\{\{(rules|manual)\}\}/g, (_, key) => VARS[key]);

  assertNoPlaceholders(rendered, provider);
  return rendered;
}

function assertNoPlaceholders(text, provider) {
  const left = text.match(/\{\{[a-z-]+\}\}/g);
  if (left) throw new Error(`${provider.id} 还有未替换的占位符：${[...new Set(left)].join(', ')}`);
}

function listFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFiles(full));
    else out.push(full);
  }
  return out;
}

// 期望的磁盘内容：路径 -> 内容
function plan() {
  const source = readFileSync(join(ROOT, 'skill', 'SKILL.md'), 'utf8');
  const files = new Map();

  for (const provider of PROVIDERS) {
    const base = join(ROOT, provider.configDir, 'skills', SKILL_NAME);
    files.set(join(base, 'SKILL.md'), renderSkill(source, provider));

    for (const file of listFiles(join(ROOT, 'skill', 'reference'))) {
      files.set(join(base, 'reference', relative(join(ROOT, 'skill', 'reference'), file)),
        readFileSync(file, 'utf8'));
    }
    for (const file of listFiles(join(ROOT, 'src'))) {
      files.set(join(base, 'scripts', relative(join(ROOT, 'src'), file)), readFileSync(file, 'utf8'));
    }
    // src/ 是 ESM，复制出去后需要自己的 package.json 才能按模块解析
    files.set(join(base, 'scripts', 'package.json'), '{\n  "type": "module",\n  "private": true\n}\n');
  }

  // DSH bundle 自包含：把引擎塞进 hooks/dsh/payload，这样整个 bundle 目录
  // 单独拷走也能跑，仓库改名/搬家也不会因为相对路径断掉而静默失效。
  const payload = join(ROOT, 'hooks', 'dsh', 'payload');
  for (const file of listFiles(join(ROOT, 'src'))) {
    files.set(join(payload, relative(join(ROOT, 'src'), file)), readFileSync(file, 'utf8'));
  }
  files.set(join(payload, 'package.json'), '{\n  "type": "module",\n  "private": true\n}\n');

  return files;
}

function main() {
  const files = plan();
  const drift = [];

  for (const [path, content] of files) {
    const rel = relative(ROOT, path).split('\\').join('/');
    if (CHECK) {
      if (!existsSync(path)) drift.push(`missing  ${rel}`);
      else if (readFileSync(path, 'utf8') !== content) drift.push(`stale    ${rel}`);
      continue;
    }
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content, 'utf8');
  }

  if (CHECK) {
    // 反向：磁盘上有、计划里没有的文件（改过名/删过规则留下的残留）
    const generatedRoots = [
      ...PROVIDERS.map((p) => join(ROOT, p.configDir, 'skills', SKILL_NAME)),
      join(ROOT, 'hooks', 'dsh', 'payload'),
    ];
    for (const base of generatedRoots) {
      if (!existsSync(base)) {
        drift.push(`missing  ${relative(ROOT, base).split('\\').join('/')}/`);
        continue;
      }
      for (const file of listFiles(base)) {
        if (!files.has(file)) drift.push(`orphan   ${relative(ROOT, file).split('\\').join('/')}`);
      }
    }
    if (drift.length) {
      console.error(`生成物与源不一致（${drift.length} 处）：`);
      for (const line of drift.slice(0, 40)) console.error(`  ${line}`);
      if (drift.length > 40) console.error(`  …还有 ${drift.length - 40} 处`);
      console.error('\n跑 `node scripts/build.mjs` 重新生成。');
      process.exit(1);
    }
    console.log(`生成物与源一致：${PROVIDERS.length} 个宿主，${files.size} 个文件。`);
    return;
  }

  console.log(`已生成 ${PROVIDERS.length} 个宿主目录，共 ${files.size} 个文件：`);
  for (const p of PROVIDERS) {
    const base = join(ROOT, p.configDir, 'skills', SKILL_NAME);
    const count = listFiles(base).length;
    console.log(`  ${p.configDir.padEnd(11)} ${p.displayName.padEnd(20)} ${count} file(s)`);
  }
}

main();
