# FootgunGuard 架构

这份文档把"四层"落到具体文件上，并写清每层**保证什么、不保证什么**。分层是照搬 Impeccable 的做法：一个检测器 + 一堆提示词不叫架构，真正的架构是知道"哪一层能给出什么强度的保证"。

## 为什么必须分层

GuardList 那 80 条不是一个难度等级的问题。它们在"能不能从文本判定"这条轴上分布得很开：

需求文本见 `GuardList_cn.txt` / `GuardList_en.txt`（两版同构，由 `tests/guardlist.test.js` 强制）。`src/rules/` 的每条规则用 ID 与需求条目一一对应。

| 类型 | 例子 | 判定所需信息 | 能给的保证 |
|---|---|---|---|
| 写法即可判定 | `strcpy(`、`a == b` 比 String、`defer` 在循环里 | 只看这一行 | 确定性：同输入同输出 |
| 需要少量结构 | `sizeof(arr)` 且 `arr` 是参数、闭包捕获循环变量 | 看一段上下文 | 启发式：基本准，边界有假阳性 |
| 需要数据流 | 有符号溢出被优化掉、use-after-free 跨函数 | 跨函数/跨文件的数据流 | 做不了（本工具不做数据流） |
| 需要意图 | 幻觉 API、伪防御、边界省略、测试同源 | 需求、真实 API、注释意图 | 人的判断 |

把第三、四类硬拗成正则，得到的是"看起来很全面、实际在制造噪音"的检测器——这是最容易犯的错，也是本项目的核心设计约束：**宁可明说做不到，不要假装做到了。**

## ① 指令层：`skill/`

**文件**：`skill/SKILL.md`（路由与总律）、`skill/reference/common.md`（12 条不可判定项的判据与反例：4 条代码判据 + 8 条交付物判据）、`skill/reference/<lang>.md`（每语言条目，由 `scripts/gen-docs.mjs` 从注册表生成）、`skill/reference/review.md`（审 diff 的流程）、`AGENTS.md`（紧凑常驻版）。

**保证**：覆盖全部 80 条，包括检测器覆盖不到的 19 条（12 条共通判据 + 7 条语言特有）。
**不保证**：模型一定遵守。这是提示词，不是机制。它靠三件事提高命中率——条目写成可判定的祈使句、每条都给出"发生什么/怎么修"、以及接在自检顺序里（回答前跑一遍八问）。

**关键设计**：文档从规则注册表生成，散文和规则不会漂移。手写的只有真正需要判断的部分（`common.md`、`review.md`、`audit.md`）。

**分发**：`skill/SKILL.md` 是唯一源，里面只有一处占位符 `{{cli}}`。`scripts/build.mjs` 把它渲染成 20 个宿主目录（`<configDir>/skills/footgun-guard/`），同时把 `reference/` 和 `src/` 复制进去，让每个宿主目录**自包含**——装到项目里就能跑 `detect`，不需要另装依赖。frontmatter 按宿主裁剪：Codex 的校验器拒绝未知键，所以 `.agents` 只有 `name`/`description`。

生成物是提交进仓库的（和 Impeccable 一样，为了 clone 完能直接用），但**不是手写面**：`build --check` 对比磁盘与源，漂移即退出 1，并被 `tests/build.test.js` 覆盖。这条测试也验证了复制出去的引擎仍返回正确退出码（2 = 有发现）。

## ② 测量层：`src/` + `src/rules/`

**文件**：`src/engine/{mask,context,lang,scan}.js`、`src/rules/{common,c,cpp,csharp,java,javascript,python,go,rust}.js`、`src/registry.js`。

**保证**：`tier: mechanical|heuristic` 的规则会被执行，产出 `{rule, file, line, severity, title, fix, ref, snippet}`。同一输入永远同一输出，无网络、无 LLM、无 AST。当前 80 条里 **19 mechanical + 42 heuristic = 61 条**可自动检测。
**不保证**：`tier: manual` 的 19 条（注册表拒绝给它们写 `detect`，见 `tests/registry.test.js`）；掩码掉的注释与字符串；宏展开；跨文件类型推断。

**流水线**

```
walk → 语言判定 → mask（注释/字符串置空，长度与换行不变）
     → 逐条规则 detect(ctx) → 收集 → 按文件/行排序
```

**掩码器是精度的基础**：所有规则只看 `ctx.masked`，只有渲染 snippet 时看 `ctx.lines`。这样注释里的 `strcpy` 示例不会误报，而 `printf("%d", sizeof(x))` 这类需要读字符串内容的地方，规则显式回到原文（见 `c-sizeof-printf`）。

JS 还额外掩码正则字面量：用"前一个非空白字符"判断 `/` 是正则开始还是除号，判错时宁可漏报也不误报。这不是设计时就想到的——是第一次跑 `detect src` 自扫时，`js-loose-equality` 在规则文件自己的正则 `/==/` 上误报 12 次才暴露的，现在有回归测试 `mask blanks js regex literals`。这也说明第②层必须能扫自己。

**假阳性的处理原则**：good fixture 必须零发现。任何一条规则在干净代码上误报，就是 bug，见 `tests/fixtures.test.js`。

## ③ 反馈层：`src/commands/hook.js` + `hooks/`

**文件**：`hooks/claude-settings.json`（Claude Code 接线片段）、`hooks/dsh/{package.json,cordis.patch.yml,index.js,locale/}`（DSH 插件）。

**保证**：编辑后把发现送回模型上下文；永远退出 0，永远不改变工具调用结果。
**不保证**：模型会修。这一层是"把事实放到模型眼前"，不是强制。

**两个宿主的机制不同，但语义一致**：

- Claude Code：`PostToolUse` 命令 hook，stdin 收 JSON，stdout 返回 `{"hookSpecificOutput":{"hookEventName":"PostToolUse","additionalContext":"..."}}`。
- DSH：`ctx.on('tools/post-execute', async (exec, result, next) => …)`——**先 `await next()`**，再把消息折进 `additionalContexts`。这是 waterfall 事件，必须委托；异常会被隔离，不会打断工具调用。

**两条纪律**（都写进了测试）：

1. 不改变下游结果（`assert.deepEqual(decision, okResult)` 在干净文件上）。
2. 非编辑类工具、失败的工具调用一律忽略。

## ④ 门禁层：`src/cli.js` + CI

**保证**：`footgun detect` 的退出码 `2`（有发现）在 CI 里能真的拦住合并；`--sarif` 能被 GitHub code scanning 消费并留在 PR 上。
**不保证**：本地默认不会拦你——交互式拒绝（DSH 的 `tools/pre-execute` deny）默认关闭，只在 `gate: true` 时启用。理由：让 agent 无法完成合法修改，比漏报一次更糟。

**为什么默认不拦**：Impeccable 的经验同样适用——确定性检测器只能看见"写法"，看不见"意图"。一个 `strcpy` 在已经校验过长度的封装里是安全的；一个 `==` 在比较枚举/`null` 时是对的。门禁放在"合并前"，那里有人的判断在回路里；交互式拦截没有。

## 数据流

```
用户/agent 写代码
   ├─ ① 写之前：SKILL/AGENTS 提供规避规则
   ├─ ③ 写之后：hook 扫描 → 发现 → 回到上下文
   ├─ ② 随时：detect 产出确定性发现
   └─ ④ 合并前：CI 退出码 2 → 阻断/标注
```

## 扩展一条规则

1. 定 `tier`：能只读文本判定的才写 `detect`；否则 `manual` + 写进 `common.md` 的判据。
2. 写 `detect(ctx)`，只用 `ctx.masked`/`ctx.maskedLines` 判定。
3. 在 `fixtures/<lang>/bad.*` 埋正例、在 `good.*` 确认不误报。
4. 跑 `node --test tests/` 与 `node scripts/gen-docs.mjs`。

注册表会在加载时校验：`manual` 带 `detect`、非 `manual` 没 `detect`、id 重复、字段缺失，都会直接抛错——规则表的自洽性不靠人记。
