// 单独跑某个语言包的 fixtures，不经过完整注册表——调规则时用这个，快。
//   node scripts/smoke.mjs c
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanText } from '../src/engine/scan.js';
import { langOf } from '../src/engine/lang.js';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const lang = process.argv[2];
const PAIRS = {
  c: ['bad.c', 'good.c'],
  cpp: ['bad.cpp', 'good.cpp'],
  csharp: ['bad.cs', 'good.cs'],
  java: ['bad.java', 'good.java'],
  javascript: ['bad.js', 'good.js'],
  python: ['bad.py', 'good.py'],
  go: ['bad.go', 'good.go'],
  rust: ['bad.rs', 'good.rs'],
};

if (!PAIRS[lang]) {
  console.error(`用法：node scripts/smoke.mjs <${Object.keys(PAIRS).join('|')}>`);
  process.exit(1);
}

const { rules } = await import(`../src/rules/${lang}.js`);

for (const name of PAIRS[lang]) {
  const file = join(ROOT, 'fixtures', lang, name);
  const code = readFileSync(file, 'utf8');
  const { findings, errors } = scanText({ file, lang: langOf(file), code, rules, displayFile: name });
  console.log(`== ${name}: ${findings.length} finding(s), ${errors.length} error(s)`);
  for (const f of findings) console.log(`   ${String(f.listNo).padEnd(7)} ${f.rule.padEnd(40)} L${f.line}  ${f.snippet.slice(0, 72)}`);
  for (const e of errors) console.log('   ERR', e.rule, e.message);
}
