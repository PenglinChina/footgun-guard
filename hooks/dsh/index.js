// FootgunGuard · DSH 插件（第③层反馈 + 可选第④层门禁）
//
// 接线依据（已在本机 DSH 源码中核实）：
// - `tools/post-execute` 是 waterfall，签名 (exec, result, next)；必须先 await next()，
//   再把内容折进返回值的 additionalContexts。异常会被隔离，不会打断工具调用。
// - `tools/pre-execute` 返回 { kind:'deny', reason, info } 才能真的拦住写入。
// - 编辑类工具名与参数：write/edit/apply_patch/str_replace_editor，路径在 exec.arguments.file_path。
// - 不要用 fs/observed 判断"被写入"：读文件也会发。
//
// 检测器的解析顺序（这样 bundle 可以单独拷走，仓库搬家也不会静默失效）：
//   1. $FOOTGUN_GUARD_BIN            显式指定
//   2. <bundle>/payload/cli.js       构建时塞进来的引擎副本（自包含）
//   3. <bundle>/../../src/cli.js     仓库内原地运行
// 三者都没有时，往 stderr 报一次明确错误，然后什么也不做——宁可吵，不要静默。

import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const name = 'footgun-guard';
export const inject = ['tools'];

const HERE = dirname(fileURLToPath(import.meta.url));
const MUTATORS = new Set(['write', 'edit', 'apply_patch', 'str_replace_editor']);

const CANDIDATES = [
  ['$FOOTGUN_GUARD_BIN', () => process.env.FOOTGUN_GUARD_BIN],
  ['payload', () => join(HERE, 'payload', 'cli.js')],
  ['repo', () => join(HERE, '..', '..', 'src', 'cli.js')],
];

export function resolveEngine() {
  for (const [source, path] of CANDIDATES) {
    const candidate = path();
    if (candidate && existsSync(candidate)) return { ok: true, path: candidate, source };
  }
  return { ok: false, path: null, source: null };
}

const engine = resolveEngine();
if (!engine.ok) {
  process.stderr.write(
    '[footgun-guard] 找不到检测器 cli.js：设 FOOTGUN_GUARD_BIN，或确认 bundle 里的 payload/ 没被删。' +
      '本次加载不会做任何检查（编辑后不会提醒）。\n',
  );
}

// DSH 的 createUserMessage 只在宿主内可解析；独立跑测试时退化成同形状的对象。
let makeMessage = (spec) => Object.freeze({ ...spec, role: 'user', id: randomUUID() });
try {
  const mod = await import('@deepseek-ai/dsh-llm');
  if (typeof mod.createUserMessage === 'function') makeMessage = mod.createUserMessage;
} catch {
  /* link 型 bundle 解析不到宿主包：用上面的等价实现 */
}

// spawnSync 而不是 execFileSync：门禁要读 exit 2 的 stdout，同时还想拿到 stderr
// （引擎崩溃/配置告警都写在 stderr，execFileSync 成功时读不到）。
function run(args, cwd) {
  return spawnSync(process.execPath, [engine.path, ...args], {
    cwd,
    encoding: 'utf8',
    timeout: 3000,
    windowsHide: true,
  });
}

// 引擎失败必须可见：以前 catch 成空字符串，第③层就"静默地活着但什么都不说"。
function failureLine(what, err) {
  const detail = String((err && (err.stderr || err.message)) || err || '未知错误')
    .trim()
    .split('\n')[0];
  return `[footgun-guard] ${what}失败，本次没有提醒：${detail}`;
}

function scan(file) {
  if (!engine.ok) return '';
  const res = run(['hook', '--file', file], dirname(file));
  if (res.error || res.status !== 0) {
    return failureLine('第③层扫描', res.error || { stderr: res.stderr });
  }
  // hook 的告警（配置无效、文件读不了）写 stderr；有发现才写 stdout。
  const warnings = (res.stderr || '').trim();
  const body = (res.stdout || '').trim();
  return [warnings, body].filter(Boolean).join('\n');
}

function gateFindings(file) {
  if (!engine.ok) return [];
  const res = run(['detect', file, '--json'], dirname(file));
  let parsed = null;
  try {
    parsed = JSON.parse(res.stdout || '');
  } catch {
    parsed = null;
  }
  // detect 用退出码 2 表示"有发现"：stdout 仍是完整 JSON，门禁必须读出来。
  if (parsed && Array.isArray(parsed.findings)) {
    // "放行"也要说清楚没检查到什么，否则用户分不清"干净"与"没看"。
    if (Array.isArray(parsed.skipped) && parsed.skipped.length) {
      process.stderr.write(
        `[footgun-guard] 门禁跳过 ${parsed.skipped.length} 个超限文件（未检查）：${parsed.skipped[0].file}\n`,
      );
    }
    if (parsed.errors) {
      process.stderr.write(`[footgun-guard] 门禁有 ${parsed.errors} 个目标未能扫描，本次放行\n`);
    }
    if (parsed.configError) {
      process.stderr.write(`[footgun-guard] 配置无效，按默认值放行：${parsed.configError}\n`);
    }
    return parsed.findings;
  }

  // 没拿到 JSON 说明引擎真的崩了（不是 exit 2）：不能假装通过就完事，
  // 但也不能因为引擎自身的 bug 锁死写操作——报一次 stderr，然后放行。
  const detail = String(res.error ? res.error.message : (res.stderr || '引擎未返回 JSON'))
    .trim()
    .split('\n')[0];
  process.stderr.write(`[footgun-guard] 门禁扫描失败，本次放行：${detail}\n`);
  return [];
}

export function apply(ctx, config = {}) {
  const gate = config.gate === true;
  const gateSeverity = config.gateSeverity || 'error';

  // 第③层：编辑后回灌。永远不阻塞、不改工具结果。
  ctx.on('tools/post-execute', async (exec, result, next) => {
    const downstream = await next();
    if (!engine.ok) return downstream;
    if (!MUTATORS.has(exec.name) || result.isError) return downstream;

    const file = exec.arguments && exec.arguments.file_path;
    if (typeof file !== 'string') return downstream;

    const text = scan(file);
    if (!text) return downstream;

    return {
      ...downstream,
      additionalContexts: [
        makeMessage({
          source: { kind: 'footgun-guard', form: 'notice', summary: 'FootgunGuard findings' },
          content: [{ type: 'text', text }],
        }),
        ...(downstream.additionalContexts || []),
      ],
    };
  });

  // 第④层（可选，默认关闭）：写入前直接拒绝。只在明确开启时生效，
  // 因为"拦截"会让 agent 无法完成合法修改；默认姿态是提示而不是拒绝。
  if (gate) {
    ctx.on('tools/pre-execute', async (exec, next) => {
      if (!engine.ok) return next();
      if (!MUTATORS.has(exec.name)) return next();
      const file = exec.arguments && exec.arguments.file_path;
      if (typeof file !== 'string') return next();

      const blocking = gateFindings(file).filter((f) => f.severity === gateSeverity);
      if (!blocking.length) return next();

      return {
        kind: 'deny',
        reason:
          `FootgunGuard blocked this write: ${blocking.length} blocking footgun(s) in ${file} — ` +
          blocking.map((f) => `L${f.line} ${f.title}`).join('; ') +
          '. Fix them, or set gate:false in the footgun-guard plugin config.',
        info: { name: 'FootgunGuardGate', code: 'FOOTGUN_BLOCKED' },
      };
    });
  }
}
