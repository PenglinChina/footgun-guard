import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ALL_RULES } from '../src/registry.js';
import { LANGUAGES, LANG_LABEL } from '../src/engine/lang.js';

// 文档从注册表生成，保证"规则改了什么、文档就说什么"。手写部分只有
// common.md / review.md / audit.md —— 那几份不靠规则表，靠判断。

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const OUT = join(ROOT, 'skill', 'reference');
mkdirSync(OUT, { recursive: true });

const TIER_LABEL = {
  mechanical: '自动检测（写法即可判定）',
  heuristic: '自动检测（启发式，可能有假阳性）',
  manual: '仅人工判断（无检测器）',
};

function normAnchor(listNo) {
  return String(listNo)
    .toLowerCase()
    .replace(/\+\+/g, 'pp')
    .replace(/#/g, 'sharp')
    .replace(/[^a-z0-9]/g, '');
}

// 规则里的 ref 可能写成 #c1、#cpp1、#js8 或规则 id；四种锚点都发一遍，去重后输出。
// 语言短名只在本文件内有意义（csharp.md 里的 #c1 不会和 c.md 的冲突）。
const SHORT = { c: 'c', cpp: 'cpp', csharp: 'c', java: 'java', python: 'python', javascript: 'js', go: 'go', rust: 'rust' };

function anchorsFor(rule, n, lang) {
  return [...new Set([rule.id, normAnchor(rule.listNo), `${SHORT[lang] || lang}${n}`, n])];
}

let written = 0;
for (const lang of LANGUAGES) {
  const rules = ALL_RULES.filter((r) => r.lang === lang);
  if (!rules.length) continue;
  const lines = [
    `# ${LANG_LABEL[lang]} · ${rules.length} 条`,
    '',
    '> 本文件由 `node scripts/gen-docs.mjs` 从 `src/rules/` 生成，请勿手改。',
    `> 改规则：编辑 \`src/rules/${lang}.js\`；查单条：\`npx footgun explain <rule-id>\`。`,
    '',
    '| 编号 | 规则 | 检测方式 |',
    '|---|---|---|',
    ...rules.map((r) => `| ${r.listNo} | [${r.title}](#${normAnchor(r.listNo)}) | ${TIER_LABEL[r.tier]} |`),
    '',
    '---',
    '',
  ];

  for (const r of rules) {
    const n = String(r.listNo).replace(/^\D+/, '');
    lines.push(anchorsFor(r, n, lang).map((a) => `<a id="${a}"></a>`).join(''));
    lines.push(`## ${r.listNo} ${r.title}`);
    lines.push('');
    lines.push(`- 检测：${TIER_LABEL[r.tier]}　严重度：${r.severity}　规则 id：\`${r.id}\``);
    lines.push(`- 修复：${r.fix}`);
    if (r.tier === 'manual') {
      lines.push('- 为什么没有检测器：这条需要读需求、读注释意图或核对真实 API 签名，文本扫描判不出来。按上面的判据人工过一遍。');
    }
    lines.push('');
  }

  writeFileSync(join(OUT, `${lang}.md`), lines.join('\n'), 'utf8');
  written++;
}

console.log(`wrote ${written} reference file(s), ${ALL_RULES.length} rule(s) total.`);
