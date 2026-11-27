// Language detection: file extension to rule pack. `.h` is treated as C
// (the common case in mixed trees); a C++ header picks up the C rules and
// misses the C++ ones, which is a documented limitation, not a silent claim.

export const LANGUAGES = ['c', 'cpp', 'csharp', 'java', 'javascript', 'python', 'go', 'rust'];

export const LANG_LABEL = {
  common: '通用',
  c: 'C',
  cpp: 'C++',
  csharp: 'C#',
  java: 'Java',
  javascript: 'JavaScript/TypeScript',
  python: 'Python',
  go: 'Go',
  rust: 'Rust',
};

const EXT_LANG = new Map([
  ['.c', 'c'],
  ['.h', 'c'],
  ['.cpp', 'cpp'],
  ['.cc', 'cpp'],
  ['.cxx', 'cpp'],
  ['.c++', 'cpp'],
  ['.hpp', 'cpp'],
  ['.hh', 'cpp'],
  ['.hxx', 'cpp'],
  ['.cs', 'csharp'],
  ['.java', 'java'],
  ['.js', 'javascript'],
  ['.jsx', 'javascript'],
  ['.mjs', 'javascript'],
  ['.cjs', 'javascript'],
  ['.ts', 'javascript'],
  ['.tsx', 'javascript'],
  // .mts/.cts 是 TypeScript 的 ESM/CJS 模块变体：不映射就会整文件静默漏扫。
  ['.mts', 'javascript'],
  ['.cts', 'javascript'],
  ['.py', 'python'],
  ['.pyi', 'python'],
  ['.go', 'go'],
  ['.rs', 'rust'],
]);

export function langOf(file) {
  const lower = String(file).toLowerCase();
  const dot = lower.lastIndexOf('.');
  if (dot === -1) return null;
  return EXT_LANG.get(lower.slice(dot)) || null;
}
