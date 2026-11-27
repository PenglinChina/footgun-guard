// GuardList 是需求源，分中英两份：GuardList_cn.txt / GuardList_en.txt。
//
// 格式（两级标题 + 固定字段，故意保持简单到能用一个 for 循环解析）：
//
//   ## <lang> · <分组名>
//   ### <ID> <标题>
//   - 问题：<这条 footgun 的失败机制>          （英文版为 - Problem: …）
//   - 检查：<怎么发现它 / 怎么写才不踩>        （英文版为 - Check: …）
//
// 解析器只认这些行；其余（文件头的说明、空行）忽略。
// 两版必须同构：同样的 ID、同样的顺序、同样的条数——由 tests/guardlist.test.js 保证。

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

export const GUARDLIST_FILES = { cn: 'GuardList_cn.txt', en: 'GuardList_en.txt' };
export const LANG_KEYS = ['common', 'c', 'cpp', 'csharp', 'java', 'python', 'javascript', 'go', 'rust'];

const FIELD_LABELS = {
  cn: { problem: '问题', check: '检查' },
  en: { problem: 'Problem', check: 'Check' },
};

export function parseGuardList(text, locale = 'cn') {
  const labels = FIELD_LABELS[locale];
  const sections = [];
  let current = null;
  let item = null;

  const pushItem = () => {
    if (!item) return;
    if (!item.problem) throw new Error(`${locale}: ${item.id} 缺少「${labels.problem}」`);
    if (!item.check) throw new Error(`${locale}: ${item.id} 缺少「${labels.check}」`);
    current.items.push(item);
    item = null;
  };

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trimEnd();

    const section = /^##\s+([a-z]+)\s*(?:·.*)?$/.exec(line.trim());
    if (section) {
      pushItem();
      const lang = section[1];
      if (!LANG_KEYS.includes(lang)) throw new Error(`${locale}: 未知语言分组 "${lang}"`);
      current = { lang, items: [] };
      sections.push(current);
      continue;
    }

    const heading = /^###\s+([A-Z]+-\d+)\s+(.+)$/.exec(line.trim());
    if (heading) {
      pushItem();
      if (!current) throw new Error(`${locale}: ${heading[1]} 出现在任何 "## 语言" 分组之前`);
      item = { id: heading[1], listNo: heading[1], title: heading[2].trim(), problem: '', check: '' };
      continue;
    }

    const field = new RegExp(`^-\\s*(?:${labels.problem}|${labels.check})[：:]\\s*(.+)$`).exec(line.trim());
    if (field) {
      if (!item) throw new Error(`${locale}: 字段出现在任何 "### ID" 之前：${line.trim()}`);
      const value = field[1].trim();
      if (line.trim().startsWith(`- ${labels.problem}`)) item.problem = value;
      else item.check = value;
      continue;
    }

    // 其余行（标题下的说明、空行、注释）一律忽略。
  }
  pushItem();

  for (const s of sections) {
    if (!s.items.length) throw new Error(`${locale}: 分组 "${s.lang}" 下没有任何条目`);
  }

  const items = sections.flatMap((s) => s.items.map((i) => ({ ...i, lang: s.lang })));
  if (!items.length) throw new Error(`${locale}: 解析不出任何条目，文件内容或格式可能已损坏`);

  const seen = new Set();
  for (const i of items) {
    if (seen.has(i.id)) throw new Error(`${locale}: 重复的 ID ${i.id}`);
    seen.add(i.id);
  }

  return { locale, sections, items, total: items.length };
}

export function readGuardList(locale = 'cn') {
  const file = GUARDLIST_FILES[locale];
  if (!file) throw new Error(`未知语言版本：${locale}（可用：${Object.keys(GUARDLIST_FILES).join(', ')}）`);
  return parseGuardList(readFileSync(join(ROOT, file), 'utf8'), locale);
}

// 两版是否同构：ID 序列、分组、条数都必须一致。
export function compareLocales(a, b) {
  const ids = (gl) => gl.items.map((i) => `${i.lang}:${i.id}`);
  const left = ids(a);
  const right = ids(b);
  const missingInB = left.filter((id) => !right.includes(id));
  const extraInB = right.filter((id) => !left.includes(id));
  const orderMismatch = missingInB.length === 0 && extraInB.length === 0 && left.join('\n') !== right.join('\n');
  return { same: !missingInB.length && !extraInB.length && !orderMismatch, missingInB, extraInB, orderMismatch };
}
