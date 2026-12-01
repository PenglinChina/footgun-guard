#!/usr/bin/env node
import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { scanTargets } from './engine/scan.js';
import { LANG_LABEL } from './engine/lang.js';
import { ALL_RULES, rulesFor, ruleById, manualRules, tierCounts } from './registry.js';
import { readGuardList } from './guardlist.js';
import { loadConfig, applyConfig, configPath, findProjectRoot } from './config.js';
import { formatText, formatJson, formatGithub, formatSarif } from './output.js';
import { runHook } from './commands/hook.js';

const HELP = `FootgunGuard — GuardList 守卫

  footgun detect [paths...] [--json|--sarif|--github] [--quiet] [--no-config]
      扫描文件或目录。退出码：0 干净 / 2 有发现 / 1 有目标无法扫描。
      被跳过（>2MB）与单规则截断（>20 条）走 stderr，不改变退出码。

  footgun detect --list-rules
      列出全部规则（含无法机械判定的 manual 项）。

  footgun list [--manual] [--lang <语言>]
      按 tier 或语言列出规则。

  footgun explain <rule-id>
      看一条规则的完整说明与修复建议。

  footgun context
      打印给 agent 的常驻指令块（第①层，写进 AGENTS.md 或由插件注入）。

  footgun hook [--file <path>]
      第③层：读宿主传来的 JSON（或 --file），挂到 PostToolUse，非阻塞地回灌发现。退出码恒为 0。

  footgun doctor
      检查配置、规则完整性、hook 接线状态。
`;

function cmdDetect(args) {
  if (args.includes('--list-rules')) {
    const rows = ALL_RULES.map((r) => `${r.id.padEnd(30)} ${r.tier.padEnd(11)} ${r.listNo.padEnd(8)} ${r.title}`);
    process.stdout.write(rows.join('\n') + '\n');
    return 0;
  }

  const targets = args.filter((a) => !a.startsWith('--'));
  if (!targets.length) targets.push('.');
  const config = args.includes('--no-config')
    ? { root: process.cwd(), ignoreRules: [], ignoreFiles: [], severity: {} }
    : loadConfig(process.cwd());

  // 配置有问题不能静默用默认值：报出来，但继续扫。回退方向是"不忽略任何东西"，
  // 只会多报，不会把发现藏起来。
  if (config.configError) {
    process.stderr.write(`footgun: 配置无效，已使用默认值：${config.configError}\n`);
  }

  const result = scanTargets(targets, { rulesFor, cwd: config.root });
  const findings = applyConfig(result.findings, config);

  const langs = new Set(result.scanned.map((s) => s.lang));
  const manualCount = [...langs].reduce((n, lang) => n + manualRules(lang).length, 0);
  const meta = {
    scanned: result.scanned.length,
    errors: result.errors.length,
    manual: manualCount,
    ...(result.skipped.length ? { skipped: result.skipped } : {}),
    ...(result.capped.length ? { capped: result.capped } : {}),
    ...(config.configError ? { configError: config.configError } : {}),
  };

  if (args.includes('--json')) {
    process.stdout.write(formatJson(findings, meta) + '\n');
  } else if (args.includes('--sarif')) {
    process.stdout.write(formatSarif(findings, ALL_RULES) + '\n');
  } else if (args.includes('--github')) {
    if (findings.length) process.stdout.write(formatGithub(findings) + '\n');
  } else if (args.includes('--quiet')) {
    if (findings.length) {
      process.stdout.write(
        `${findings.length} footgun(s) found.\n${findings.map((f) => `${f.file}:${f.line} ${f.rule}`).join('\n')}\n`,
      );
    }
  } else {
    process.stdout.write(formatText(findings, { manualCount, scanned: result.scanned.length, languages: langs.size }) + '\n');
  }

  // 没扫成的、被截断的都走 stderr：退出码语义不变，但不再无声。
  for (const err of result.errors) process.stderr.write(`footgun: ${err.file}: ${err.message}\n`);
  const shownSkipped = result.skipped.slice(0, 5);
  for (const skip of shownSkipped) process.stderr.write(`footgun: 跳过 ${skip.file}（${skip.message}）\n`);
  if (result.skipped.length > shownSkipped.length) {
    process.stderr.write(`footgun: 还有 ${result.skipped.length - shownSkipped.length} 个超限文件未扫描\n`);
  }
  if (result.capped.length) {
    process.stderr.write(`footgun: 规则 ${result.capped.join(', ')} 命中超过 20 条，输出已截断\n`);
  }

  if (result.errors.length) return 1;
  return findings.length ? 2 : 0;
}

function cmdList(args) {
  const onlyManual = args.includes('--manual');
  const langIndex = args.indexOf('--lang');
  const lang = langIndex !== -1 ? args[langIndex + 1] : null;

  const rows = ALL_RULES.filter((r) => (!lang || r.lang === lang) && (!onlyManual || r.tier === 'manual'));
  for (const r of rows) {
    process.stdout.write(`${r.id.padEnd(32)} ${r.tier.padEnd(11)} ${String(r.listNo).padEnd(8)} ${r.title}\n`);
  }
  process.stdout.write(`\n${rows.length} rule(s).\n`);
  return 0;
}

function cmdExplain(args) {
  const id = args[0];
  const rule = id ? ruleById(id) : null;
  if (!rule) {
    process.stderr.write(`footgun: unknown rule ${id || '(missing)'}\n`);
    return 1;
  }
  const lines = [
    `${rule.id}  [${rule.tier}]  ${rule.listNo}  ${LANG_LABEL[rule.lang] || rule.lang}`,
    '',
    `问题：${rule.title}`,
    `修复：${rule.fix}`,
    `文档：${rule.ref}`,
  ];
  if (rule.tier === 'manual') {
    lines.push('', '这条规则不会被自动检测：它需要读需求、读注释意图或核对真实 API 签名。');
  }
  process.stdout.write(lines.join('\n') + '\n');
  return 0;
}

// 第①层：常驻指令块。由 AGENTS.md 引用，或由 DSH 插件每轮注入。
function cmdContext() {
  const counts = tierCounts();
  const langs = [...new Set(ALL_RULES.map((r) => r.lang))].filter((l) => l !== 'common');
  // 共通条目在上面逐条列出，下面的人工清单只列语言特有项，避免同一批规则出现两次。
  const manual = ALL_RULES.filter((r) => r.tier === 'manual' && r.lang !== 'common');
  const lines = [
    'FOOTGUN-GUARD ACTIVE — GuardList 守卫已启用。',
    '',
    `规则：${ALL_RULES.length} 条（${langs.map((l) => LANG_LABEL[l] || l).join(' / ')}）。`,
    `其中可自动检测 ${counts.mechanical + counts.heuristic} 条，仅能人工判断 ${counts.manual} 条。`,
    '',
    '写代码、改代码、读现有代码、交付汇报时，逐条规避下列问题；结束前自检一遍。',
    '',
    '## 共通（任何语言/任务）',
    '- 幻觉 API：不写没在本地依赖/标准库里确认过签名的函数、参数顺序、版本。',
    '- 过时 API：能编译不等于该用；先确认当前的等价 API。',
    '- 伪安全防御：检查必须改变控制流或返回错误；只写日志的检查不算防御。',
    '- 边界省略：注释里提到的边界，下面必须找得到对应分支；找不到就删掉那句话。',
    '- 测试同源偏差：按需求写期望值并写死，不要用被测函数生成期望值。',
    '- 目标替换：交付物解决的必须是原始需求；换了目标要在汇报里明说。',
    '- 语义漂移：规格里的默认值、顺序、错误语义要能在代码里找到对应。',
    '- 静默接受：没证据的结论标"未验证"，不要替证据下结论。',
    '- 伪修复：失败信号消失必须因为行为变对，回滚后原失败要复现。',
    '- 架构失配：新增依赖方向要符合项目分层，跨层要说明理由。',
    '- 范围蔓延：diff 每个文件都要对应任务；"顺手改"拆出去或写明。',
    '- 过度自信：说"完成/通过"前贴出实际运行的命令与结果。',
    '- 未验证降级：验证手段失效时写清边界与置信度，禁止默认"没问题"。',
    '',
    '## 各语言专属条目',
    ...langs.map((l) => `- ${LANG_LABEL[l] || l}: 见 skill/reference/${l}.md（${ALL_RULES.filter((r) => r.lang === l).length} 条）`),
    '',
    '## 各语言只能人工判断的条目（没有检测器，必须自己看）',
    ...manual.map((r) => `- ${r.listNo} ${r.title}`),
    '',
    '机器检查：`npx footgun detect <path>`（有发现时退出码 2）；编辑后 hook 会自动提醒。',
  ];
  process.stdout.write(lines.join('\n') + '\n');
  return 0;
}

function cmdDoctor() {
  const root = findProjectRoot(process.cwd());
  const config = loadConfig(process.cwd());
  const counts = tierCounts();
  const checks = [];

  checks.push(['node', process.version, 'ok']);
  checks.push(['project root', root, 'ok']);
  checks.push(['config', config.exists ? configPath(root) : `${configPath(root)} (未创建，使用默认值)`, 'ok']);
  if (config.configError) checks.push(['config 解析', config.configError, 'fail']);

  const gl = readGuardList();
  const present = new Set(ALL_RULES.map((r) => `${r.lang}:${r.listNo}`));
  const missing = gl.items.filter((i) => !present.has(`${i.lang}:${i.listNo}`)).map((i) => i.listNo);
  checks.push([
    '规则总数',
    `${ALL_RULES.length} / GuardList ${gl.total}（mechanical ${counts.mechanical} / heuristic ${counts.heuristic} / manual ${counts.manual}）`,
    ALL_RULES.length === gl.total ? 'ok' : 'fail',
  ]);
  checks.push([
    'GuardList 覆盖',
    missing.length ? `缺 ${missing.slice(0, 8).join(', ')}${missing.length > 8 ? ` 等 ${missing.length} 条` : ''}` : `${gl.total} / ${gl.total} 条编号`,
    missing.length === 0 ? 'ok' : 'fail',
  ]);

  const claudeSettings = join(root, '.claude', 'settings.json');
  const localSettings = join(root, '.claude', 'settings.local.json');
  let wired = false;
  for (const file of [claudeSettings, localSettings]) {
    if (!existsSync(file)) continue;
    try {
      const raw = readFileSync(file, 'utf8');
      if (raw.includes('footgun') && raw.includes('hook')) wired = true;
    } catch {
      /* 读不到就当没接 */
    }
  }
  // 未接线不是失败（接线是可选项），但要标 INFO：别让 "ok 未接线" 自相矛盾。
  checks.push(['Claude Code hook', wired ? '已接线' : '未接线（见 hooks/claude-settings.json）', wired ? 'ok' : 'info']);
  // DSH 插件是否真的装的是"这个 checkout"，而不只是"某个同名包装过"。
  // 之前只看依赖名存在，于是在一份副本里也会显示已安装——那是误报。
  const dshHome = process.env.DSH_HOME || join(homedir(), '.dsh');
  const profilesDir = join(dshHome, 'profiles');
  const bundleDir = join(root, 'hooks', 'dsh');
  const canonical = (p) => {
    try {
      return realpathSync(p).toLowerCase();
    } catch {
      return p.toLowerCase();
    }
  };
  const samePath = (a, b) => canonical(a) === canonical(b);

  let installed = null;
  if (existsSync(profilesDir)) {
    for (const profile of readdirSync(profilesDir)) {
      const manifest = join(profilesDir, profile, 'package.json');
      if (!existsSync(manifest)) continue;
      try {
        const deps = JSON.parse(readFileSync(manifest, 'utf8')).dependencies || {};
        const spec = deps['@local/footgun-guard'];
        if (spec) installed = { profile, target: String(spec).replace(/^link:/i, '') };
      } catch {
        /* 读不动就当没装 */
      }
    }
  }

  let dshState;
  if (!installed) {
    dshState = existsSync(bundleDir) ? '未安装（bundle 已就位，用 install_bundle 装）' : '缺失';
  } else if (samePath(installed.target, bundleDir)) {
    dshState = `已安装（profile: ${installed.profile} → 本仓库）`;
  } else {
    dshState = `已安装，但指向别处：${installed.target}（本 checkout 未生效）`;
  }
  checks.push([
    'DSH 插件',
    dshState,
    installed ? (samePath(installed.target, bundleDir) ? 'ok' : 'warn') : existsSync(bundleDir) ? 'info' : 'fail',
  ]);

  const payloadCli = join(bundleDir, 'payload', 'cli.js');
  checks.push([
    'bundle 自包含',
    existsSync(payloadCli) ? '有 payload/，整个 bundle 目录可单独拷走' : '缺 payload/，只能原地运行',
    existsSync(payloadCli) ? 'ok' : 'fail',
  ]);

  const TAG = { ok: 'ok  ', info: 'INFO', warn: 'WARN', fail: 'FAIL' };
  for (const [name, value, status] of checks) {
    process.stdout.write(`${TAG[status] || TAG.fail}  ${name.padEnd(18)} ${value}\n`);
  }
  const failed = checks.filter(([, , status]) => status === 'fail').length;
  process.stdout.write(`\n${failed ? `${failed} 项需要处理。` : '全部通过。'}\n`);
  return failed ? 1 : 0;
}

function main(argv) {
  const [cmd = 'detect', ...rest] = argv;
  switch (cmd) {
    case 'detect':
      return cmdDetect(rest);
    case 'list':
      return cmdList(rest);
    case 'explain':
      return cmdExplain(rest);
    case 'context':
      return cmdContext();
    case 'hook':
      return runHook(rest);
    case 'doctor':
      return cmdDoctor();
    case 'version':
    case '--version':
    case '-v':
      process.stdout.write('footgun-guard 0.1.0\n');
      return 0;
    case 'help':
    case '--help':
    case '-h':
      process.stdout.write(HELP);
      return 0;
    default:
      process.stderr.write(`footgun: unknown command ${cmd}\n\n${HELP}`);
      return 1;
  }
}

process.exitCode = main(process.argv.slice(2));
