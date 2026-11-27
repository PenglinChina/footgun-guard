# Rust · 6 条

> 本文件由 `node scripts/gen-docs.mjs` 从 `src/rules/` 生成，请勿手改。
> 改规则：编辑 `src/rules/rust.js`；查单条：`npx footgun explain <rule-id>`。

| 编号 | 规则 | 检测方式 |
|---|---|---|
| RUST-1 | [value moved：所有权转移后继续使用原变量（rustc 编译期已拦截，无需规则）](#rust1) | 仅人工判断（无检测器） |
| RUST-2 | [借用冲突：可变借用与不可变借用不能同时存在（rustc 编译期已拦截，无需规则）](#rust2) | 仅人工判断（无检测器） |
| RUST-3 | [生命周期错误：引用不能比被引用的值活得更久（rustc 编译期已拦截，无需规则）](#rust3) | 仅人工判断（无检测器） |
| RUST-4 | [自引用结构体：字段指向自身，结构体按值移动后引用失效（需要 Pin 才安全）](#rust4) | 自动检测（启发式，可能有假阳性） |
| RUST-5 | [RefCell 借用重叠：同一个值上可变借用与另一借用同时存在，运行时 panic 而不是编译错误](#rust5) | 自动检测（启发式，可能有假阳性） |
| RUST-6 | [Drop 里 panic：栈展开期间再 panic 会直接 abort 整个进程，catch_unwind 也兜不住](#rust6) | 自动检测（启发式，可能有假阳性） |

---

<a id="rust-use-of-moved-value"></a><a id="rust1"></a><a id="1"></a>
## RUST-1 value moved：所有权转移后继续使用原变量（rustc 编译期已拦截，无需规则）

- 检测：仅人工判断（无检测器）　严重度：error　规则 id：`rust-use-of-moved-value`
- 修复：编译器已强制，无需规则：rustc 直接报 `E0382 use of moved value`。确实要多处使用时用 `Clone`、`Rc<T>` / `Arc<T>`，或把参数改成 `&T`。
- 为什么没有检测器：这条需要读需求、读注释意图或核对真实 API 签名，文本扫描判不出来。按上面的判据人工过一遍。

<a id="rust-borrow-conflict"></a><a id="rust2"></a><a id="2"></a>
## RUST-2 借用冲突：可变借用与不可变借用不能同时存在（rustc 编译期已拦截，无需规则）

- 检测：仅人工判断（无检测器）　严重度：error　规则 id：`rust-borrow-conflict`
- 修复：编译器已强制，无需规则（E0502 / E0499）：缩小借用作用域、用 `split_at_mut` 拆开互斥区间，或把共享可变状态交给 `RefCell` / `Mutex` 并承担运行时成本。
- 为什么没有检测器：这条需要读需求、读注释意图或核对真实 API 签名，文本扫描判不出来。按上面的判据人工过一遍。

<a id="rust-lifetime-error"></a><a id="rust3"></a><a id="3"></a>
## RUST-3 生命周期错误：引用不能比被引用的值活得更久（rustc 编译期已拦截，无需规则）

- 检测：仅人工判断（无检测器）　严重度：error　规则 id：`rust-lifetime-error`
- 修复：编译器已强制，无需规则（E0597 / E0106）：返回 owned 值代替借用、把生命周期参数写进结构体，或改用 `Rc` / `Arc` 共享所有权。
- 为什么没有检测器：这条需要读需求、读注释意图或核对真实 API 签名，文本扫描判不出来。按上面的判据人工过一遍。

<a id="rust-self-referential-struct"></a><a id="rust4"></a><a id="4"></a>
## RUST-4 自引用结构体：字段指向自身，结构体按值移动后引用失效（需要 Pin 才安全）

- 检测：自动检测（启发式，可能有假阳性）　严重度：warning　规则 id：`rust-self-referential-struct`
- 修复：把自引用数据放到堆上并禁止移动：`Pin<Box<Self>>` + `PhantomPinned`，或干脆把两个字段拆成两个结构体。字段借用的是 arena 里其他节点时可以忽略本条。

<a id="rust-refcell-double-borrow"></a><a id="rust5"></a><a id="5"></a>
## RUST-5 RefCell 借用重叠：同一个值上可变借用与另一借用同时存在，运行时 panic 而不是编译错误

- 检测：自动检测（启发式，可能有假阳性）　严重度：error　规则 id：`rust-refcell-double-borrow`
- 修复：把 `borrow_mut()` 缩到一条语句并立刻释放：`c.borrow_mut().push(x);`；确实需要长时间持有时用 `try_borrow_mut()` 并显式处理失败，或换成 `&mut` / `Cell`。

<a id="rust-drop-panic"></a><a id="rust6"></a><a id="6"></a>
## RUST-6 Drop 里 panic：栈展开期间再 panic 会直接 abort 整个进程，catch_unwind 也兜不住

- 检测：自动检测（启发式，可能有假阳性）　严重度：error　规则 id：`rust-drop-panic`
- 修复：Drop 里不要 panic：用 `if let Err(e) = ... { log::error!("{e}") }` 吞掉错误；需要释放的资源先 `Option::take` 取出来，在 Drop 之外处理。
