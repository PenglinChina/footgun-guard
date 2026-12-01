const LEVEL = { error: 'error', warning: 'warning', advisory: 'note' };

export function formatText(findings, { manualCount = 0, scanned = 0, languages = 0 } = {}) {
  const lines = [];
  if (manualCount) {
    lines.push(`Note: ${manualCount} GuardList item(s) cannot be decided from text alone (hallucinated APIs,` +
      ' fake defenses, omitted edge cases, tests that mirror the implementation, and deliverable-quality checks' +
      ' such as goal substitution or fake fixes). Run `/footgun review` on the' +
      ' diff for those. Findings below are an undercount, not a clean bill of health.');
    lines.push('');
  }
  for (const f of findings) {
    lines.push(`${f.file}:${f.line}:${f.col}  ${f.severity.padEnd(8)} ${f.rule}  ${f.title}`);
    if (f.snippet) lines.push(`    ${f.snippet}`);
    if (f.fix) lines.push(`    fix: ${f.fix}`);
  }
  if (findings.length) lines.push('');
  lines.push(
    findings.length
      ? `${findings.length} finding(s) across ${languages} language(s); ${scanned} file(s) checked.`
      : `No findings in ${scanned} file(s) scanned.`,
  );
  return lines.join('\n');
}

export function formatJson(findings, meta = {}) {
  return JSON.stringify({ version: 1, findings, ...meta }, null, 2);
}

// GitHub workflow command：属性以逗号分隔，属性值和正文里的 `%`、`\r`、`\n`
// 必须百分号转义；文件名里出现逗号会把属性值截断，同样转义。
function cmdEscape(value) {
  return String(value)
    .replace(/%/g, '%25')
    .replace(/\r/g, '%0D')
    .replace(/\n/g, '%0A')
    .replace(/,/g, '%2C');
}

export function formatGithub(findings) {
  return findings
    .map((f) => {
      const kind = f.severity === 'error' ? 'error' : 'warning';
      const title = cmdEscape(`FootgunGuard ${f.rule}`);
      const body = cmdEscape(`${f.title}${f.fix ? ` — fix: ${f.fix}` : ''}`);
      return `::${kind} file=${cmdEscape(f.file)},line=${f.line},col=${f.col},title=${title}::${body}`;
    })
    .join('\n');
}

export function formatSarif(findings, rules = []) {
  const used = new Set(findings.map((f) => f.rule));
  const driverRules = rules
    .filter((r) => used.has(r.id))
    .map((r) => ({
      id: r.id,
      name: r.id,
      shortDescription: { text: r.title },
      fullDescription: { text: `${r.title}（GuardList ${r.listNo}）` },
      help: { text: r.fix, markdown: `**fix**: ${r.fix}` },
      defaultConfiguration: { level: LEVEL[r.severity] || 'warning' },
      properties: { listNo: r.listNo, tier: r.tier, language: r.lang },
    }));

  const results = findings.map((f) => ({
    ruleId: f.rule,
    level: LEVEL[f.severity] || 'warning',
    message: { text: `${f.title}${f.fix ? ` — ${f.fix}` : ''}` },
    locations: [
      {
        physicalLocation: {
          artifactLocation: { uri: String(f.file).split('\\').join('/') },
          region: { startLine: f.line, startColumn: f.col },
        },
      },
    ],
    partialFingerprints: { footgunRule: `${f.rule}:${f.file}:${f.line}` },
  }));

  return JSON.stringify(
    {
      $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
      version: '2.1.0',
      runs: [
        {
          tool: {
            driver: {
              name: 'FootgunGuard',
              informationUri: 'https://github.com/footgun-guard/footgun-guard',
              rules: driverRules,
            },
          },
          results,
        },
      ],
    },
    null,
    2,
  );
}
