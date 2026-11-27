import test from 'node:test';
import assert from 'node:assert/strict';
import {
  readGuardList,
  compareLocales,
  parseGuardList,
  GUARDLIST_FILES,
  LANG_KEYS,
} from '../src/guardlist.js';
import { ALL_RULES } from '../src/registry.js';

const CN = readGuardList('cn');
const EN = readGuardList('en');

test('both locales parse into the same shape', () => {
  for (const [locale, gl] of [['cn', CN], ['en', EN]]) {
    assert.ok(gl.total > 0, `${locale}: 解析出 0 条`);
    assert.deepEqual(gl.sections.map((s) => s.lang), LANG_KEYS, `${locale}: 语言分组与顺序必须固定`);
    for (const item of gl.items) {
      assert.match(item.id, /^[A-Z]+-\d+$/, `${locale}: 非法 ID ${item.id}`);
      assert.ok(item.title && item.title.length >= 2, `${locale}: ${item.id} 缺标题`);
      assert.ok(item.problem && item.problem.length >= 8, `${locale}: ${item.id} 的"问题"太短`);
      assert.ok(item.check && item.check.length >= 8, `${locale}: ${item.id} 的"检查"太短`);
    }
  }
});

test('the English file is structurally identical to the Chinese one', () => {
  const diff = compareLocales(CN, EN);
  assert.deepEqual(diff.missingInB, [], '英文版缺少这些 ID');
  assert.deepEqual(diff.extraInB, [], '英文版多出这些 ID');
  assert.equal(diff.orderMismatch, false, '两版的 ID 顺序必须一致');
  assert.equal(EN.total, CN.total);
});

test('both locales map one-to-one onto the rule registry', () => {
  const ruleIds = new Set(ALL_RULES.map((r) => r.listNo));
  for (const [locale, gl] of [['cn', CN], ['en', EN]]) {
    const missing = gl.items.filter((i) => !ruleIds.has(i.id)).map((i) => i.id);
    assert.deepEqual(missing, [], `${locale}: 这些条目没有对应规则`);
  }
  const declared = new Set(CN.items.map((i) => i.id));
  const orphan = ALL_RULES.filter((r) => !declared.has(r.listNo)).map((r) => r.id);
  assert.deepEqual(orphan, [], '这些规则在 GuardList 里没有对应条目');
});

test('the parser rejects malformed input instead of silently returning nothing', () => {
  assert.throws(() => parseGuardList('随便一段文字，没有标题', 'cn'), /解析不出任何条目/);
  assert.throws(() => parseGuardList('## klingon · X\n### X-1 t\n- 问题：aaaaaaa\n- 检查：bbbbbbb', 'cn'), /未知语言分组/);
  assert.throws(() => parseGuardList('## c · C\n### C-1 t\n- 问题：只有问题没有检查', 'cn'), /缺少/);
  assert.throws(() => parseGuardList('## c · C\n### C-1 a\n- 问题：xxxxxxx\n- 检查：yyyyyyy\n### C-1 b\n- 问题：xxxxxxx\n- 检查：yyyyyyy', 'cn'), /重复的 ID/);
});

test('the two files are the only requirement source', () => {
  const files = Object.values(GUARDLIST_FILES);
  assert.equal(files.length, 2);
  assert.ok(files.includes('GuardList_cn.txt'));
  assert.ok(files.includes('GuardList_en.txt'));
});
