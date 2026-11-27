# Go · 7 条

> 本文件由 `node scripts/gen-docs.mjs` 从 `src/rules/` 生成，请勿手改。
> 改规则：编辑 `src/rules/go.js`；查单条：`npx footgun explain <rule-id>`。

| 编号 | 规则 | 检测方式 |
|---|---|---|
| GO-1 | [接口的 nil 陷阱：接口里装着 `(*T)(nil)` 时 interface != nil，判空会误判成有值](#go1) | 自动检测（启发式，可能有假阳性） |
| GO-2 | [goroutine 泄漏（可能）：在没有 ctx/done/select 退出路径时阻塞在 channel 收发上，会永久占住](#go2) | 自动检测（启发式，可能有假阳性） |
| GO-3 | [切片底层数组共享（可能）：`b := a[:]` 之后 `append(b, ...)` 可能写进 a 的底层数组，悄悄改掉 a](#go3) | 自动检测（启发式，可能有假阳性） |
| GO-4 | [向 nil map 写入会直接 panic："assignment to entry in nil map"](#go4) | 自动检测（启发式，可能有假阳性） |
| GO-5 | [循环里的 defer 会一直累积到函数返回才执行，句柄/锁可能耗尽](#go5) | 自动检测（写法即可判定） |
| GO-6 | [`x.(T)` 单返回值形式在类型不符时直接 panic；应使用 comma-ok 形式](#go6) | 自动检测（写法即可判定） |
| GO-7 | [整数窄化转换（可能）静默截断：Go 的转换不检查范围，超出部分直接丢高位](#go7) | 自动检测（启发式，可能有假阳性） |

---

<a id="go-nil-interface"></a><a id="go1"></a><a id="1"></a>
## GO-1 接口的 nil 陷阱：接口里装着 `(*T)(nil)` 时 interface != nil，判空会误判成有值

- 检测：自动检测（启发式，可能有假阳性）　严重度：warning　规则 id：`go-nil-interface`
- 修复：返回 error 时直接 `return nil`；必须返回指针时在函数内先判 `if p == nil { return nil }`，不要靠调用方判接口。

<a id="go-goroutine-leak"></a><a id="go2"></a><a id="2"></a>
## GO-2 goroutine 泄漏（可能）：在没有 ctx/done/select 退出路径时阻塞在 channel 收发上，会永久占住

- 检测：自动检测（启发式，可能有假阳性）　严重度：warning　规则 id：`go-goroutine-leak`
- 修复：给收发加 `select { case ...: case <-ctx.Done(): return }`，或用带 buffer / 关闭信号的 channel，保证每条阻塞路径都有出口。

<a id="go-slice-alias-append"></a><a id="go3"></a><a id="3"></a>
## GO-3 切片底层数组共享（可能）：`b := a[:]` 之后 `append(b, ...)` 可能写进 a 的底层数组，悄悄改掉 a

- 检测：自动检测（启发式，可能有假阳性）　严重度：warning　规则 id：`go-slice-alias-append`
- 修复：需要独立副本时用 `b := append([]T(nil), a...)` / `slices.Clone(a)`；复用同一数组时写明容量约束。

<a id="go-nil-map-write"></a><a id="go4"></a><a id="4"></a>
## GO-4 向 nil map 写入会直接 panic："assignment to entry in nil map"

- 检测：自动检测（启发式，可能有假阳性）　严重度：error　规则 id：`go-nil-map-write`
- 修复：声明后立刻 `m = make(map[K]V)`（或 `m := map[K]V{}`）；注意读 nil map 和 delete 是安全的，只有写会 panic。

<a id="go-defer-in-loop"></a><a id="go5"></a><a id="5"></a>
## GO-5 循环里的 defer 会一直累积到函数返回才执行，句柄/锁可能耗尽

- 检测：自动检测（写法即可判定）　严重度：warning　规则 id：`go-defer-in-loop`
- 修复：把循环体抽成小函数，让 defer 在每次迭代结束时执行；或改成显式 `f.Close()` 并在错误路径上处理。

<a id="go-type-assert-panic"></a><a id="go6"></a><a id="6"></a>
## GO-6 `x.(T)` 单返回值形式在类型不符时直接 panic；应使用 comma-ok 形式

- 检测：自动检测（写法即可判定）　严重度：error　规则 id：`go-type-assert-panic`
- 修复：写成 `v, ok := x.(T)` 并处理 `!ok`；类型分支用 `switch v := x.(type)`。

<a id="go-int-truncation"></a><a id="go7"></a><a id="7"></a>
## GO-7 整数窄化转换（可能）静默截断：Go 的转换不检查范围，超出部分直接丢高位

- 检测：自动检测（启发式，可能有假阳性）　严重度：warning　规则 id：`go-int-truncation`
- 修复：转换前显式判范围（`if v > math.MaxInt32 || v < math.MinInt32 { ... }`），或改用更宽的类型/strconv 解析。
