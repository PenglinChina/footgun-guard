// 跨版本可用的测试入口。
//
// 不用 `node --test "tests/**/*.test.js"`：那是 Node 21+ 的 glob 支持，
// 而 package.json 声明的是 >=18.19。这里自己枚举文件再传给 --test，
// 18 与 24 上是同一个行为。
import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const files = readdirSync(join(ROOT, 'tests'))
  .filter((name) => name.endsWith('.test.js'))
  .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  .map((name) => join('tests', name));

if (!files.length) {
  console.error('tests/ 下没有找到 *.test.js');
  process.exit(1);
}

const result = spawnSync(process.execPath, ['--test', ...files], { cwd: ROOT, stdio: 'inherit' });
process.exit(result.status === null ? 1 : result.status);
