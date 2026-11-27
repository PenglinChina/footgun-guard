import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { scanText } from '../src/engine/scan.js';
import { rulesFor, ALL_RULES } from '../src/registry.js';
import { langOf } from '../src/engine/lang.js';
import { readGuardList } from '../src/guardlist.js';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const GL = readGuardList();

const FILE = {
  c: 'bad.c',
  cpp: 'bad.cpp',
  csharp: 'bad.cs',
  java: 'bad.java',
  python: 'bad.py',
  javascript: 'bad.js',
  go: 'bad.go',
  rust: 'bad.rs',
};

const GOOD = {
  c: 'good.c',
  cpp: 'good.cpp',
  csharp: 'good.cs',
  java: 'good.java',
  python: 'good.py',
  javascript: 'good.js',
  go: 'good.go',
  rust: 'good.rs',
};

// 期望值同样从 GuardList.txt 推：某语言段落里的每条编号，减去该语言的 manual 规则。
// 加一条要求后，这里会自动要求 fixtures 里有对应正例。
const manualNos = new Set(ALL_RULES.filter((r) => r.tier === 'manual').map((r) => `${r.lang}:${r.listNo}`));
const EXPECTED = Object.fromEntries(
  GL.sections
    .filter((s) => s.lang !== 'common')
    .map((s) => [s.lang, s.items.map((i) => i.listNo).filter((no) => !manualNos.has(`${s.lang}:${no}`))]),
);

function scan(lang, name) {
  const file = join(ROOT, 'fixtures', lang, name);
  const code = readFileSync(file, 'utf8');
  return scanText({ file, lang: langOf(file), code, rules: rulesFor(langOf(file)), displayFile: name });
}

for (const [lang, expected] of Object.entries(EXPECTED)) {
  test(`${lang}: bad fixture hits every machine-checkable GuardList item`, () => {
    const { findings, errors } = scan(lang, FILE[lang]);
    assert.deepEqual(errors, [], 'no rule may throw');
    const found = new Set(findings.map((f) => f.listNo));
    const missing = expected.filter((no) => !found.has(no));
    assert.deepEqual(missing, [], `${lang} fixture did not trigger: ${missing.join(', ')}`);
  });

  test(`${lang}: good fixture produces no findings`, () => {
    const { findings } = scan(lang, GOOD[lang]);
    const detail = findings.map((f) => `${f.rule} L${f.line}: ${f.snippet}`).join('\n');
    assert.deepEqual(findings, [], `false positives in ${GOOD[lang]}:\n${detail}`);
  });
}

test('every non-manual rule is exercised by at least one fixture', () => {
  const covered = new Set();
  for (const [lang, name] of Object.entries(FILE)) {
    for (const f of scan(lang, name).findings) covered.add(f.rule);
  }
  const unexercised = ALL_RULES.filter((r) => r.tier !== 'manual' && !covered.has(r.id)).map((r) => r.id);
  assert.deepEqual(unexercised, [], `rules with no positive fixture: ${unexercised.join(', ')}`);
});
