// 把某个宿主目录装进项目或全局技能路径。
//   node scripts/install.mjs --host dsh [--scope project|global] [--dir <path>]
//
// 复制的是 scripts/build.mjs 生成的产物（自带 reference/ 与 scripts/），
// 所以装完即可直接用，不需要再装依赖。只复制文件，不改宿主配置；hook 接线是单独一步。
import { cpSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const SKILL_NAME = 'footgun-guard';

// 宿主短名 -> 仓库内生成物目录。与 scripts/build.mjs 的 provider 表对应。
const PROVIDERS = {
  claude: '.claude',
  cursor: '.cursor',
  dsh: '.dsh',
  agents: '.agents',
  codex: '.agents',
  github: '.github',
  gemini: '.gemini',
  kiro: '.kiro',
  opencode: '.opencode',
  pi: '.pi',
  omp: '.omp',
  qoder: '.qoder',
  trae: '.trae',
  'trae-cn': '.trae-cn',
  rovodev: '.rovodev',
  vibe: '.vibe',
  veto: '.veto',
  grok: '.grok',
  antigravity: '.agent',
  hermes: '.hermes',
  devin: '.devin',
};

// 全局技能目录：只收"有公开文档依据"的那些（依据 Impeccable 的宿主映射表）。
// 其余宿主没有公认的全局技能位置，宁可不做，也不编一个看起来合理的路径——
// 那正是 GuardList 共通1 里的"幻觉 API"。
const XDG_CONFIG = process.env.XDG_CONFIG_HOME || join(homedir(), '.config');
const GLOBAL = {
  '.claude': join(homedir(), '.claude', 'skills'),
  '.dsh': join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'skills'),
  '.agents': join(homedir(), '.agents', 'skills'),
  '.grok': join(homedir(), '.grok', 'skills'),
  '.hermes': join(process.env.HERMES_HOME || join(homedir(), '.hermes'), 'skills'),
  '.qoder': join(homedir(), '.qoder', 'skills'),
  '.rovodev': join(homedir(), '.rovodev', 'skills'),
  '.vibe': join(homedir(), '.vibe', 'skills'),
  '.trae': join(homedir(), '.trae', 'skills'),
  '.trae-cn': join(homedir(), '.trae-cn', 'skills'),
  '.devin': join(XDG_CONFIG, 'devin', 'skills'),
};

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? fallback : args[i + 1];
};

const host = flag('host', 'agents');
const scope = flag('scope', 'project');
const explicitDir = flag('dir', null);

const configDir = PROVIDERS[host];
if (!configDir) {
  console.error(`未知宿主：${host}\n可用：${Object.keys(PROVIDERS).join(' / ')}`);
  process.exit(1);
}

const source = join(ROOT, configDir, 'skills', SKILL_NAME);
if (!existsSync(join(source, 'SKILL.md'))) {
  console.error(`找不到 ${source}\n先跑：node scripts/build.mjs`);
  process.exit(1);
}

let dest = explicitDir;
if (!dest && scope === 'global') {
  const base = GLOBAL[configDir];
  if (!base) {
    console.error(
      `没有 ${host} 的公认全局技能目录，不做猜测。\n` +
        `用 --dir <path> 指定目标，或改用 --scope project 装进当前项目。`,
    );
    process.exit(1);
  }
  dest = join(base, SKILL_NAME);
}
if (!dest) dest = join(process.cwd(), configDir, 'skills', SKILL_NAME);

mkdirSync(dirname(dest), { recursive: true });
cpSync(source, dest, { recursive: true });

console.log(`已安装到 ${dest}（来自 ${configDir}/skills/${SKILL_NAME}）`);
console.log('含 SKILL.md、reference/ 与自带引擎 scripts/，无需另外安装依赖。');
console.log('下一步：');
console.log(`  直接运行：node "${join(dest, 'scripts', 'cli.js')}" context`);
console.log('  自动提醒：Claude Code 合并 hooks/claude-settings.json；DSH 安装 hooks/dsh 这个 bundle');
