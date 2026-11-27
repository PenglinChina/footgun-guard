import { hits } from '../engine/context.js';

// GuardList 共通 5 条。
//
// 其中 4 条（幻觉 API、伪安全防御、边界条件省略、测试同源偏差）在原理上
// 不可机械判定：它们取决于"真实库签名是什么""注释声称什么""需求是什么"，
// 而这些信息不在被扫描的文本里。把它们硬编码成正则只会制造假阳性，所以
// 它们以 tier:'manual' 存在于注册表里，由第①层 playbook 和第③层 review
// 命令承担。这一点在 detect 的输出里会明说，不假装已覆盖。

// 过时 API 表：只收"调用点即可判定、且替代品唯一"的条目。
// 表外的过时 API 属于人工判断。
const DEPRECATED = [
  { lang: 'javascript', re: /\bdocument\s*\.\s*write(?:ln)?\s*\(/, name: 'document.write', instead: '用 DOM API 或框架渲染' },
  { lang: 'javascript', re: /\.substr\s*\(/, name: 'String.prototype.substr', instead: 'slice(start, end) 或 substring' },
  { lang: 'javascript', re: /\bunescape\s*\(|\bescape\s*\(/, name: 'escape/unescape', instead: 'encodeURIComponent/decodeURIComponent' },
  { lang: 'javascript', re: /\barguments\s*\.\s*callee\b/, name: 'arguments.callee', instead: '给函数表达式命名，或改用递归调用' },
  { lang: 'python', re: /\bdatetime\s*\.\s*utcnow\s*\(/, name: 'datetime.utcnow()', instead: 'datetime.now(datetime.UTC)' },
  { lang: 'python', re: /\bimport\s+imp\b|\bfrom\s+imp\s+import\b/, name: 'imp', instead: 'importlib' },
  { lang: 'python', re: /\bassertEqual[s]?\s*\(/, name: 'unittest assertEquals', instead: 'assertEqual 无 s（3.12 起弃用复数形式）' },
  { lang: 'python', re: /\basyncio\s*\.\s*get_event_loop\s*\(\s*\)/, name: 'asyncio.get_event_loop()', instead: 'asyncio.get_running_loop()（协程内）或 asyncio.run()' },
  { lang: 'java', re: /\bnew\s+(?:Integer|Double|Long|Float|Short|Byte|Boolean|Character)\s*\(/, name: 'new Integer(...) 等装箱构造器', instead: 'Integer.valueOf(...)，或自动装箱' },
  { lang: 'java', re: /\.\s*finalize\s*\(\s*\)/, name: 'Object.finalize', instead: '显式关闭 / try-with-resources / Cleaner' },
  { lang: 'java', re: /\bThread\s*\.\s*stop\s*\(|\.\s*suspend\s*\(\s*\)|\.\s*resume\s*\(\s*\)/, name: 'Thread.stop/suspend/resume', instead: '协作式中断标志 + interrupt()' },
  { lang: 'csharp', re: /\bnew\s+WebClient\s*\(/, name: 'WebClient', instead: 'HttpClient（单例复用）' },
  { lang: 'csharp', re: /\bThread\s*\.\s*Abort\s*\(|\.\s*Abort\s*\(\s*\)/, name: 'Thread.Abort', instead: 'CancellationToken 协作取消' },
  { lang: 'go', re: /\bioutil\s*\./, name: 'io/ioutil', instead: 'io 与 os（Go 1.16 起）' },
  { lang: 'rust', re: /\bmem\s*::\s*uninitialized\b|\bstd\s*::\s*mem\s*::\s*uninitialized\b/, name: 'mem::uninitialized', instead: 'MaybeUninit' },
  { lang: 'rust', re: /\btry!\s*\(/, name: 'try! 宏', instead: '? 运算符' },
];

export const rules = [
  {
    id: 'common-hallucinated-api',
    listNo: 'COMMON-1',
    lang: 'common',
    tier: 'manual',
    severity: 'error',
    title: '幻觉 API：不存在的标准库函数、错误的参数顺序、版本不匹配的 API',
    fix: '调用前在本地 SDK/依赖源码里确认签名；不确定就查文档，不要凭记忆写。',
    ref: 'reference/common.md#共通1',
  },
  {
    id: 'common-deprecated-api',
    listNo: 'COMMON-2',
    lang: 'common',
    tier: 'heuristic',
    severity: 'warning',
    title: '过时 API 的"正确使用"：能编译、能跑，但语义已被取代或即将移除',
    fix: '换成该语言当前的等价 API；迁移前确认目标版本真的提供了替代品。',
    ref: 'reference/common.md#共通2',
    detect(ctx) {
      const rows = DEPRECATED.filter((row) => row.lang === ctx.lang);
      const out = [];
      for (const row of rows) {
        for (const hit of hits(ctx, row.re)) {
          out.push({ ...hit, snippet: `${row.name} → ${row.instead} :: ${hit.snippet}` });
        }
      }
      return out;
    },
  },
  {
    id: 'common-fake-defense',
    listNo: 'COMMON-3',
    lang: 'common',
    tier: 'manual',
    severity: 'error',
    title: '伪安全的防御代码：看起来在防御，实际拦不住它声称要拦的东西',
    fix: '问一句"这个检查失败时，谁能观察到"；检查必须改变控制流或返回错误，而不是只写一行日志。',
    ref: 'reference/common.md#共通3',
  },
  {
    id: 'common-omitted-edge-case',
    listNo: 'COMMON-4',
    lang: 'common',
    tier: 'manual',
    severity: 'error',
    title: '边界条件的"合理省略"：注释说会处理，代码里没有处理',
    fix: '注释里提到的每个边界，都要能在下面找到对应的分支或提前返回；找不到就删掉那句话。',
    ref: 'reference/common.md#共通4',
  },
  {
    id: 'common-test-mirrors-impl',
    listNo: 'COMMON-5',
    lang: 'common',
    tier: 'manual',
    severity: 'error',
    title: '测试与实现同源偏差：按实现的逻辑写断言，而不是按需求写断言',
    fix: '从需求推导期望值并写死在测试里；不要调用被测函数去生成期望值，也不要复制实现的分支结构。',
    ref: 'reference/common.md#共通5',
  },
];
