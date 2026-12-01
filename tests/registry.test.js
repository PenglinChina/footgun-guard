import test from 'node:test';
import assert from 'node:assert/strict';
import { ALL_RULES, rulesFor, ruleById, manualRules, tierCounts } from '../src/registry.js';
import { readGuardList } from '../src/guardlist.js';

// 需求源是 GuardList_cn.txt（与 _en 同构）。这里不再抄一份计数：段标题、条数、ID 全部从它解析，
// 所以加一条要求时，测试会自动要求对应的规则存在。
const GL = readGuardList();

test('registry matches the GuardList one-to-one', () => {
  assert.equal(ALL_RULES.length, GL.total, `GuardList 有 ${GL.total} 条，注册表有 ${ALL_RULES.length} 条`);
  for (const section of GL.sections) {
    const actual = ALL_RULES.filter((r) => r.lang === section.lang).length;
    assert.equal(actual, section.items.length, `${section.title}: GuardList ${section.items.length} 条，规则 ${actual} 条`);
  }
});

test('every GuardList item has a rule, and every rule has a GuardList item', () => {
  const byNo = new Map(ALL_RULES.map((r) => [`${r.lang}:${r.listNo}`, r]));
  const missing = GL.items.filter((i) => !byNo.has(`${i.lang}:${i.listNo}`)).map((i) => i.listNo);
  assert.deepEqual(missing, [], `这些 GuardList 条目还没有规则：${missing.join(', ')}`);

  const wanted = new Set(GL.items.map((i) => `${i.lang}:${i.listNo}`));
  const orphan = ALL_RULES.filter((r) => !wanted.has(`${r.lang}:${r.listNo}`)).map((r) => `${r.id}(${r.listNo})`);
  assert.deepEqual(orphan, [], `这些规则在 GuardList 里找不到对应条目：${orphan.join(', ')}`);
});

test('every rule has the documented shape', () => {
  for (const r of ALL_RULES) {
    assert.match(r.id, /^[a-z0-9]+(-[a-z0-9]+)+$/, `bad id: ${r.id}`);
    assert.ok(r.title && r.title.length > 3, `${r.id} needs a title`);
    assert.ok(r.fix && r.fix.length > 3, `${r.id} needs a fix`);
    assert.ok(['mechanical', 'heuristic', 'manual'].includes(r.tier), `${r.id} bad tier`);
    assert.ok(['error', 'warning', 'advisory'].includes(r.severity), `${r.id} bad severity`);
    assert.ok(r.ref && r.ref.startsWith('reference/'), `${r.id} bad ref`);
    assert.ok(r.ref.endsWith('.md') || r.ref.includes('.md#'), `${r.id} ref must point at a markdown file`);
  }
});

test('listNo numbers are unique per language', () => {
  const seen = new Set();
  for (const r of ALL_RULES) {
    const key = `${r.lang}:${r.listNo}`;
    assert.ok(!seen.has(key), `duplicate listNo ${key}`);
    seen.add(key);
  }
});

test('manual rules never claim to be machine-checked', () => {
  for (const r of ALL_RULES) {
    if (r.tier === 'manual') assert.equal(r.detect, undefined, `${r.id} is manual but has detect`);
    else assert.equal(typeof r.detect, 'function', `${r.id} is ${r.tier} but has no detect`);
  }
});

test('the four un-decidable common items are manual, not faked', () => {
  for (const id of ['common-hallucinated-api', 'common-fake-defense', 'common-omitted-edge-case', 'common-test-mirrors-impl']) {
    const rule = ruleById(id);
    assert.ok(rule, `missing ${id}`);
    assert.equal(rule.tier, 'manual', `${id} must stay manual: it cannot be decided from text`);
  }
});

test('the eight deliverable-quality common items are manual, not faked', () => {
  const ids = [
    'common-goal-substitution',
    'common-semantic-drift',
    'common-silent-acceptance',
    'common-fake-fix',
    'common-arch-mismatch',
    'common-scope-creep',
    'common-overconfident-done',
    'common-unverified-downgrade',
  ];
  for (const id of ids) {
    const rule = ruleById(id);
    assert.ok(rule, `missing ${id}`);
    assert.equal(rule.lang, 'common', `${id} must be a common rule`);
    assert.equal(rule.tier, 'manual', `${id} must stay manual: it judges the deliverable, not the text`);
    assert.equal(rule.detect, undefined, `${id} must not define detect()`);
  }
});

test('rulesFor returns common plus the language pack', () => {
  const c = rulesFor('c');
  assert.ok(c.some((r) => r.lang === 'common'));
  assert.ok(c.some((r) => r.lang === 'c'));
  assert.ok(!c.some((r) => r.lang === 'java'));
});

test('manualRules is a non-empty honest subset', () => {
  assert.ok(manualRules('c').length >= 1);
  const counts = tierCounts();
  assert.equal(counts.mechanical + counts.heuristic + counts.manual, GL.total);
  assert.ok(counts.manual >= 4);
});
