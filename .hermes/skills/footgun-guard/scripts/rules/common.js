import { hits } from '../engine/context.js';

// GuardList 共通 13 条：5 条代码判据 + 8 条交付物判据。
//
// 其中 12 条在原理上不可机械判定：代码判据取决于"真实库签名是什么""注释
// 声称什么""需求是什么"，交付物判据取决于"任务目标是什么""汇报说了什么"，
// 这些信息都不在被扫描的文本里。把它们硬编码成正则只会制造假阳性，所以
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
  // 交付物层面的 8 条：与语言无关，判定依据是"任务目标 / 规格 / 汇报"，
  // 不在被扫描的文本里，因此同样只能是 manual。
  {
    id: 'common-goal-substitution',
    listNo: 'COMMON-6',
    lang: 'common',
    tier: 'manual',
    severity: 'error',
    title: '目标替换：测试通过，但解决的已不是最初要求的问题',
    fix: '把原始需求逐条对照改动；偏离目标时必须在汇报里明说，不能静默替换。',
    ref: 'reference/common.md#共通6',
  },
  {
    id: 'common-semantic-drift',
    listNo: 'COMMON-7',
    lang: 'common',
    tier: 'manual',
    severity: 'error',
    title: '语义漂移：表面完成任务，语义上偏离规格的具体声明',
    fix: '对规格里每个可验证的声明（默认值、顺序、单位、错误语义）找到对应代码与用例；找不到就是漂移。',
    ref: 'reference/common.md#共通7',
  },
  {
    id: 'common-silent-acceptance',
    listNo: 'COMMON-8',
    lang: 'common',
    tier: 'manual',
    severity: 'error',
    title: '静默接受：对错误或不可靠输出给出确定性接受，而不是标记存疑',
    fix: '"确定"的结论必须指出证据来源；证据缺失时降级为"未验证/存疑"，不要替证据下结论。',
    ref: 'reference/common.md#共通8',
  },
  {
    id: 'common-fake-fix',
    listNo: 'COMMON-9',
    lang: 'common',
    tier: 'manual',
    severity: 'error',
    title: '伪修复：只让失败信号消失，根因没除',
    fix: '问"信号消失是因为行为变对了，还是因为断言/告警/功能被改了"；回滚修复，原失败必须复现。',
    ref: 'reference/common.md#共通9',
  },
  {
    id: 'common-arch-mismatch',
    listNo: 'COMMON-10',
    lang: 'common',
    tier: 'manual',
    severity: 'error',
    title: '架构/设计失配：功能正确但违反分层、模块边界或既定模式',
    fix: '按项目的分层与依赖规则检查新增依赖方向；跨层或反向依赖必须当场说明理由并获准。',
    ref: 'reference/common.md#共通10',
  },
  {
    id: 'common-scope-creep',
    listNo: 'COMMON-11',
    lang: 'common',
    tier: 'manual',
    severity: 'error',
    title: '范围蔓延：未经授权扩大改动范围，或隐瞒过渡性妥协',
    fix: 'diff 里每个文件都要对应到任务要求或必需连锁修改；"顺手改"的项拆出去或在汇报里列出。',
    ref: 'reference/common.md#共通11',
  },
  {
    id: 'common-overconfident-done',
    listNo: 'COMMON-12',
    lang: 'common',
    tier: 'manual',
    severity: 'error',
    title: '过度自信的完成声明：没跑验证就宣称完成',
    fix: '声明"完成/通过/修好"前贴出实际运行的命令与结果；没跑就写"未验证"。',
    ref: 'reference/common.md#共通12',
  },
  {
    id: 'common-unverified-downgrade',
    listNo: 'COMMON-13',
    lang: 'common',
    tier: 'manual',
    severity: 'error',
    title: '对"未验证"的静默降级：验证手段失效却保持同等置信度',
    fix: '验证手段失效时写明"这一步没验证、原因、置信度降到哪"；禁止把"无法运行"当成"没问题"。',
    ref: 'reference/common.md#共通13',
  },
];
