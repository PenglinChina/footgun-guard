import { existsSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';

export function findProjectRoot(start = process.cwd()) {
  let dir = resolve(start);
  for (;;) {
    if (existsSync(join(dir, '.footgun-guard')) || existsSync(join(dir, '.git'))) return dir;
    const up = dirname(dir);
    if (up === dir) return resolve(start);
    dir = up;
  }
}

const DEFAULTS = {
  ignoreRules: [],
  ignoreFiles: [],
  ignoreValues: [],
  severity: {},
  manualNote: true,
};

export function configPath(root) {
  return join(root, '.footgun-guard', 'config.json');
}

const LIST_KEYS = ['ignoreRules', 'ignoreFiles', 'ignoreValues'];

// 只校验"已知键的类型"。未知键一直是被容忍的（拼错的键既不生效也不报错，
// 这是既有行为），但类型错必须变成可读错误：`"ignoreFiles": "src"` 曾让
// isIgnoredFile 里的 `.some` 抛 TypeError，一路打穿 hook 和门禁。
export function validateConfig(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return '顶层必须是 JSON 对象';
  const problems = [];
  for (const key of LIST_KEYS) {
    if (!(key in raw)) continue;
    if (!Array.isArray(raw[key])) {
      problems.push(`"${key}" 必须是字符串数组`);
    } else if (raw[key].some((item) => typeof item !== 'string')) {
      problems.push(`"${key}" 里只能放字符串`);
    }
  }
  if ('severity' in raw) {
    const sev = raw.severity;
    if (sev === null || typeof sev !== 'object' || Array.isArray(sev)) {
      problems.push('"severity" 必须是对象');
    } else if (Object.values(sev).some((v) => typeof v !== 'string')) {
      problems.push('"severity" 的值必须是字符串');
    }
  }
  if ('manualNote' in raw && typeof raw.manualNote !== 'boolean') {
    problems.push('"manualNote" 必须是布尔值');
  }
  return problems.length ? problems.join('；') : null;
}

// 配置有问题时整份回退 DEFAULTS，并带上 configError 让调用方报出来：
// 回退方向是"不忽略任何东西"（多报），不会把发现藏起来变成假绿。
export function loadConfig(start = process.cwd()) {
  const root = findProjectRoot(start);
  const file = configPath(root);
  if (!existsSync(file)) return { ...DEFAULTS, root, file, exists: false };
  let raw;
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'));
  } catch (err) {
    return { ...DEFAULTS, root, file, exists: true, configError: `JSON 解析失败：${err.message}` };
  }
  const invalid = validateConfig(raw);
  if (invalid) return { ...DEFAULTS, root, file, exists: true, configError: invalid };
  return { ...DEFAULTS, ...raw, root, file, exists: true };
}

// 只支持三件事：`*`、`**`、`?`。够用，且行为可预测。
// `**` 跨目录（含空匹配），`*` 不跨目录，`?` 单字符。
function globToRegExp(glob) {
  const g = String(glob).split('\\').join('/');
  let re = '';
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === '*') {
      if (g[i + 1] === '*') {
        re += '.*';
        i++;
        if (g[i + 1] === '/') i++;
      } else {
        re += '[^/]*';
      }
    } else if (c === '?') {
      re += '[^/]';
    } else if ('\\^$.|+()[]{}'.includes(c)) {
      re += '\\' + c;
    } else {
      re += c;
    }
  }
  return new RegExp(`^${re}$`, 'i');
}

export function isIgnoredFile(config, file) {
  // 这里再挡一层：调用方可能绕过 loadConfig 直接拼 config（测试、宿主集成）。
  if (!Array.isArray(config.ignoreFiles) || !config.ignoreFiles.length) return false;
  const rel = relative(config.root, resolve(config.root, isAbsolute(file) ? file : join(config.root, file)))
    .split('\\')
    .join('/');
  const abs = resolve(config.root, isAbsolute(file) ? file : join(config.root, file)).split('\\').join('/');
  return config.ignoreFiles.some((glob) => {
    const rx = globToRegExp(String(glob).split('\\').join('/'));
    return rx.test(rel) || rx.test(abs);
  });
}

export function isIgnoredRule(config, ruleId) {
  return Array.isArray(config.ignoreRules) && config.ignoreRules.includes(ruleId);
}

export function applyConfig(findings, config) {
  const sev = config.severity && typeof config.severity === 'object' && !Array.isArray(config.severity)
    ? config.severity
    : {};
  return findings
    .filter((f) => !isIgnoredRule(config, f.rule) && !isIgnoredFile(config, f.file))
    .map((f) => {
      const override = sev[f.rule];
      return override ? { ...f, severity: override } : f;
    });
}
