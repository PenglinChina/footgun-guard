import { rules as common } from './rules/common.js';
import { rules as c } from './rules/c.js';
import { rules as cpp } from './rules/cpp.js';
import { rules as csharp } from './rules/csharp.js';
import { rules as java } from './rules/java.js';
import { rules as javascript } from './rules/javascript.js';
import { rules as python } from './rules/python.js';
import { rules as go } from './rules/go.js';
import { rules as rust } from './rules/rust.js';

const PACKS = { common, c, cpp, csharp, java, javascript, python, go, rust };

export const ALL_RULES = Object.values(PACKS).flat();

const seen = new Set();
for (const rule of ALL_RULES) {
  if (seen.has(rule.id)) throw new Error(`duplicate rule id: ${rule.id}`);
  seen.add(rule.id);
  if (rule.tier !== 'manual' && typeof rule.detect !== 'function') {
    throw new Error(`rule ${rule.id} is ${rule.tier} but has no detect()`);
  }
  if (rule.tier === 'manual' && typeof rule.detect === 'function') {
    throw new Error(`rule ${rule.id} is manual but defines detect(); manual rules are never machine-checked`);
  }
}

const BY_LANG = new Map();
for (const rule of ALL_RULES) {
  if (!BY_LANG.has(rule.lang)) BY_LANG.set(rule.lang, []);
  BY_LANG.get(rule.lang).push(rule);
}

export function rulesFor(lang) {
  return [...common, ...(BY_LANG.get(lang) || [])];
}

export function ruleById(id) {
  return ALL_RULES.find((r) => r.id === id) || null;
}

export function manualRules(lang) {
  const pool = lang ? [...common, ...(BY_LANG.get(lang) || [])] : ALL_RULES;
  return pool.filter((r) => r.tier === 'manual');
}

export function tierCounts() {
  return ALL_RULES.reduce(
    (acc, r) => {
      acc[r.tier] = (acc[r.tier] || 0) + 1;
      return acc;
    },
    { mechanical: 0, heuristic: 0, manual: 0 },
  );
}
