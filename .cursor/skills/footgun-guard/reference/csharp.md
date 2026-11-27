# C# · 12 条

> 本文件由 `node scripts/gen-docs.mjs` 从 `src/rules/` 生成，请勿手改。
> 改规则：编辑 `src/rules/csharp.js`；查单条：`npx footgun explain <rule-id>`。

| 编号 | 规则 | 检测方式 |
|---|---|---|
| CS-1 | [闭包捕获 for 循环变量：所有委托/线程看到的都是循环结束时的最终值](#cs1) | 自动检测（启发式，可能有假阳性） |
| CS-2 | [LINQ 延迟执行被多次枚举：同一个查询在不同时间点给出不同结果](#cs2) | 自动检测（启发式，可能有假阳性） |
| CS-3 | [async 方法里同步阻塞：.Result / .Wait() 在同步上下文下直接死锁](#cs3) | 自动检测（写法即可判定） |
| CS-4 | [`throw ex;` 把堆栈跟踪重置到这一行，原始出错位置永久丢失](#cs4) | 自动检测（写法即可判定） |
| CS-5 | [用 lambda 订阅事件后无法取消，发布者会一直强引用订阅者](#cs5) | 自动检测（启发式，可能有假阳性） |
| CS-6 | [可空引用类型只是警告：默认关着，或写 #nullable disable 把 NRT 关掉](#cs6) | 自动检测（启发式，可能有假阳性） |
| CS-7 | [lock(this) 把锁暴露给外部；lock 块里 await 会释放锁再死锁](#cs7) | 自动检测（写法即可判定） |
| CS-8 | [struct 是值类型：foreach 变量或 lambda 参数只是副本，改它不会改集合（可能）](#cs8) | 自动检测（启发式，可能有假阳性） |
| CS-9 | [字符串比较默认按当前文化：同一份数据在不同机器上得出不同结果](#cs9) | 自动检测（启发式，可能有假阳性） |
| CS-10 | [IDisposable 只靠 GC 兜底：句柄/连接占用到终结器才释放，进程可能先耗尽](#cs10) | 自动检测（启发式，可能有假阳性） |
| CS-11 | [P/Invoke 的封送假设：托管布局不等于原生布局，字段顺序/大小/字符集都可能对不上](#cs11) | 仅人工判断（无检测器） |
| CS-12 | [Parse 默认用当前文化：小数点和日期格式随机器变，"1.5" 在德语区解析失败](#cs12) | 自动检测（启发式，可能有假阳性） |

---

<a id="csharp-closure-loop-variable"></a><a id="cs1"></a><a id="c1"></a><a id="1"></a>
## CS-1 闭包捕获 for 循环变量：所有委托/线程看到的都是循环结束时的最终值

- 检测：自动检测（启发式，可能有假阳性）　严重度：error　规则 id：`csharp-closure-loop-variable`
- 修复：把值拷进循环体内的局部变量再捕获：`for (int i = 0; ...) { int copy = i; actions.Add(() => Use(copy)); }`；或改用 `foreach`（C# 5 起每次迭代都是新变量）。

<a id="csharp-linq-deferred-execution"></a><a id="cs2"></a><a id="c2"></a><a id="2"></a>
## CS-2 LINQ 延迟执行被多次枚举：同一个查询在不同时间点给出不同结果

- 检测：自动检测（启发式，可能有假阳性）　严重度：warning　规则 id：`csharp-linq-deferred-execution`
- 修复：确实要重复遍历就物化一次：`var list = query.ToList();`；只遍历一次就把它写在 foreach 里，别存成中间变量。

<a id="csharp-async-sync-block"></a><a id="cs3"></a><a id="c3"></a><a id="3"></a>
## CS-3 async 方法里同步阻塞：.Result / .Wait() 在同步上下文下直接死锁

- 检测：自动检测（写法即可判定）　严重度：error　规则 id：`csharp-async-sync-block`
- 修复：一路 await 到底：`var value = await task;`。真要在同步方法里等，用 `task.GetAwaiter().GetResult()` 并确认没有同步上下文。

<a id="csharp-rethrow-ex"></a><a id="cs4"></a><a id="c4"></a><a id="4"></a>
## CS-4 `throw ex;` 把堆栈跟踪重置到这一行，原始出错位置永久丢失

- 检测：自动检测（写法即可判定）　严重度：warning　规则 id：`csharp-rethrow-ex`
- 修复：重抛什么都不写：`catch (Exception ex) { Log(ex); throw; }`；要换类型就包一层：`throw new XException("...", ex);`。

<a id="csharp-event-lambda-unsubscribe"></a><a id="cs5"></a><a id="c5"></a><a id="5"></a>
## CS-5 用 lambda 订阅事件后无法取消，发布者会一直强引用订阅者

- 检测：自动检测（启发式，可能有假阳性）　严重度：warning　规则 id：`csharp-event-lambda-unsubscribe`
- 修复：把处理函数存成字段或具名方法，订阅/退订用同一个引用：`Handler h = (s, e) => ...; src.Changed += h; src.Changed -= h;`；或用弱事件模式。

<a id="csharp-nrt-not-enforced"></a><a id="cs6"></a><a id="c6"></a><a id="6"></a>
## CS-6 可空引用类型只是警告：默认关着，或写 #nullable disable 把 NRT 关掉

- 检测：自动检测（启发式，可能有假阳性）　严重度：warning　规则 id：`csharp-nrt-not-enforced`
- 修复：项目级打开：`<Nullable>enable</Nullable>`；把警告当错误：`<WarningsAsErrors>nullable</WarningsAsErrors>`；不要用 `#nullable disable` 局部关掉。

<a id="csharp-lock-this-and-await"></a><a id="cs7"></a><a id="c7"></a><a id="7"></a>
## CS-7 lock(this) 把锁暴露给外部；lock 块里 await 会释放锁再死锁

- 检测：自动检测（写法即可判定）　严重度：warning　规则 id：`csharp-lock-this-and-await`
- 修复：用私有的 `private readonly object _gate = new object();` 当锁；要等待就先把数据取出来，出了 lock 再 `await`。

<a id="csharp-struct-mutation-lost"></a><a id="cs8"></a><a id="c8"></a><a id="8"></a>
## CS-8 struct 是值类型：foreach 变量或 lambda 参数只是副本，改它不会改集合（可能）

- 检测：自动检测（启发式，可能有假阳性）　严重度：warning　规则 id：`csharp-struct-mutation-lost`
- 修复：下标写回：`for (int i = 0; i < pts.Count; i++) pts[i] = new Point(...);`；或让元素变 class；C# 7.2 起可用 `foreach (ref var p in span)`。

<a id="csharp-culture-sensitive-string"></a><a id="cs9"></a><a id="c9"></a><a id="9"></a>
## CS-9 字符串比较默认按当前文化：同一份数据在不同机器上得出不同结果

- 检测：自动检测（启发式，可能有假阳性）　严重度：warning　规则 id：`csharp-culture-sensitive-string`
- 修复：比较一律显式指定：`string.Equals(a, b, StringComparison.Ordinal)`、`a.StartsWith(prefix, StringComparison.Ordinal)`、`a.IndexOf(x, StringComparison.Ordinal)`。

<a id="csharp-idisposable-not-disposed"></a><a id="cs10"></a><a id="c10"></a><a id="10"></a>
## CS-10 IDisposable 只靠 GC 兜底：句柄/连接占用到终结器才释放，进程可能先耗尽

- 检测：自动检测（启发式，可能有假阳性）　严重度：warning　规则 id：`csharp-idisposable-not-disposed`
- 修复：`using var x = new ...;` 或 `using (var x = new ...) { }`；字段则由类的 Dispose 负责，并把类本身实现成 IDisposable。

<a id="csharp-pinvoke-marshaling"></a><a id="cs11"></a><a id="c11"></a><a id="11"></a>
## CS-11 P/Invoke 的封送假设：托管布局不等于原生布局，字段顺序/大小/字符集都可能对不上

- 检测：仅人工判断（无检测器）　严重度：error　规则 id：`csharp-pinvoke-marshaling`
- 修复：声明式锁死布局：`[StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]` 并给数组字段加 `[MarshalAs(UnmanagedType.ByValTStr, SizeConst = N)]`，与 native 头文件逐字段核对；能不用 P/Invoke 就不用。
- 为什么没有检测器：这条需要读需求、读注释意图或核对真实 API 签名，文本扫描判不出来。按上面的判据人工过一遍。

<a id="csharp-culture-dependent-parse"></a><a id="cs12"></a><a id="c12"></a><a id="12"></a>
## CS-12 Parse 默认用当前文化：小数点和日期格式随机器变，"1.5" 在德语区解析失败

- 检测：自动检测（启发式，可能有假阳性）　严重度：warning　规则 id：`csharp-culture-dependent-parse`
- 修复：显式指定：`double.Parse(s, CultureInfo.InvariantCulture)`、`DateTime.Parse(s, CultureInfo.InvariantCulture, DateTimeStyles.None)`；输出同理用 `ToString(CultureInfo.InvariantCulture)`。
