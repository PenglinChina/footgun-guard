# C · 12 条

> 本文件由 `node scripts/gen-docs.mjs` 从 `src/rules/` 生成，请勿手改。
> 改规则：编辑 `src/rules/c.js`；查单条：`npx footgun explain <rule-id>`。

| 编号 | 规则 | 检测方式 |
|---|---|---|
| C-1 | [realloc 先覆盖后检查：失败时原指针丢失，内存泄漏](#c1) | 自动检测（写法即可判定） |
| C-2 | [数组退化：函数参数里的 sizeof(arr) 是 sizeof(指针)，不是数组大小](#c2) | 自动检测（启发式，可能有假阳性） |
| C-3 | [无符号回绕：`len - 1 < 10` 在 len 为 0 时永远为真](#c3) | 自动检测（启发式，可能有假阳性） |
| C-4 | [返回局部变量地址，或返回悬空的复合字面量](#c4) | 自动检测（启发式，可能有假阳性） |
| C-5 | [宏参数多次求值：MAX(x++, 2) 让 x 自增两次](#c5) | 自动检测（启发式，可能有假阳性） |
| C-6 | [信号处理函数中访问普通共享变量：非 sig_atomic_t、非 volatile 时行为未定义](#c6) | 自动检测（启发式，可能有假阳性） |
| C-7 | [文件流上输出后直接输入，没有 fflush / fseek](#c7) | 自动检测（启发式，可能有假阳性） |
| C-8 | [strcpy 与 \0：多一个字节就是溢出](#c8) | 自动检测（写法即可判定） |
| C-9 | [有符号整数溢出是未定义行为，编译器可以优化掉你的检查](#c9) | 仅人工判断（无检测器） |
| C-10 | [sizeof 的返回类型是 size_t，用 %d 打印是未定义行为](#c10) | 自动检测（写法即可判定） |
| C-11 | [未初始化变量读取的是"不确定值"](#c11) | 自动检测（启发式，可能有假阳性） |
| C-12 | [双重释放与释放后使用](#c12) | 自动检测（启发式，可能有假阳性） |

---

<a id="c-realloc-overwrite"></a><a id="c1"></a><a id="1"></a>
## C-1 realloc 先覆盖后检查：失败时原指针丢失，内存泄漏

- 检测：自动检测（写法即可判定）　严重度：error　规则 id：`c-realloc-overwrite`
- 修复：`void *tmp = realloc(p, n); if (!tmp) { /* 处理，保留 p */ } p = tmp;`

<a id="c-sizeof-array-param"></a><a id="c2"></a><a id="2"></a>
## C-2 数组退化：函数参数里的 sizeof(arr) 是 sizeof(指针)，不是数组大小

- 检测：自动检测（启发式，可能有假阳性）　严重度：error　规则 id：`c-sizeof-array-param`
- 修复：把长度作为额外参数传进来，或用 `sizeof(arr) / sizeof(arr[0])` 在调用方算好。

<a id="c-unsigned-wrap"></a><a id="c3"></a><a id="3"></a>
## C-3 无符号回绕：`len - 1 < 10` 在 len 为 0 时永远为真

- 检测：自动检测（启发式，可能有假阳性）　严重度：error　规则 id：`c-unsigned-wrap`
- 修复：先判空再减：`if (len == 0 || len - 1 >= 10)`，或把比较改写成 `len < 11`。

<a id="c-return-local-address"></a><a id="c4"></a><a id="4"></a>
## C-4 返回局部变量地址，或返回悬空的复合字面量

- 检测：自动检测（启发式，可能有假阳性）　严重度：error　规则 id：`c-return-local-address`
- 修复：改成调用方传入缓冲区、返回 malloc 的内存（并写清谁释放），或把对象提升为 static（并说明重入问题）。

<a id="c-macro-double-eval"></a><a id="c5"></a><a id="5"></a>
## C-5 宏参数多次求值：MAX(x++, 2) 让 x 自增两次

- 检测：自动检测（启发式，可能有假阳性）　严重度：error　规则 id：`c-macro-double-eval`
- 修复：把宏换成 `static inline` 函数，或约束调用方只传无副作用表达式（并在宏名/注释里写明）。

<a id="c-signal-handler-shared"></a><a id="c6"></a><a id="6"></a>
## C-6 信号处理函数中访问普通共享变量：非 sig_atomic_t、非 volatile 时行为未定义

- 检测：自动检测（启发式，可能有假阳性）　严重度：warning　规则 id：`c-signal-handler-shared`
- 修复：处理函数里只改 `volatile sig_atomic_t` 标志；把真正的逻辑放到主循环里。

<a id="c-stream-write-then-read"></a><a id="c7"></a><a id="7"></a>
## C-7 文件流上输出后直接输入，没有 fflush / fseek

- 检测：自动检测（启发式，可能有假阳性）　严重度：error　规则 id：`c-stream-write-then-read`
- 修复：在切换方向前调用 `fflush(fp)`（写转读）或 `fseek(fp, 0, SEEK_...)`。

<a id="c-unsafe-string-fn"></a><a id="c8"></a><a id="8"></a>
## C-8 strcpy 与 \0：多一个字节就是溢出

- 检测：自动检测（写法即可判定）　严重度：error　规则 id：`c-unsafe-string-fn`
- 修复：用带长度的 `snprintf` / `strlcpy` / `memcpy`，并显式保证结尾有 \0 且目标容量足够。

<a id="c-signed-overflow-ub"></a><a id="c9"></a><a id="9"></a>
## C-9 有符号整数溢出是未定义行为，编译器可以优化掉你的检查

- 检测：仅人工判断（无检测器）　严重度：error　规则 id：`c-signed-overflow-ub`
- 修复：用 `__builtin_add_overflow` / 无符号运算 / 更宽的类型做检查，不要依赖 `if (a + b < a)`。
- 为什么没有检测器：这条需要读需求、读注释意图或核对真实 API 签名，文本扫描判不出来。按上面的判据人工过一遍。

<a id="c-sizeof-printf"></a><a id="c10"></a><a id="10"></a>
## C-10 sizeof 的返回类型是 size_t，用 %d 打印是未定义行为

- 检测：自动检测（写法即可判定）　严重度：error　规则 id：`c-sizeof-printf`
- 修复：用 `%zu`（C99 起）或把值转成 `(unsigned long)` 配 `%lu`；MSVC 用 `%Iu`。

<a id="c-uninitialized-pointer"></a><a id="c11"></a><a id="11"></a>
## C-11 未初始化变量读取的是"不确定值"

- 检测：自动检测（启发式，可能有假阳性）　严重度：warning　规则 id：`c-uninitialized-pointer`
- 修复：声明时就初始化（指针写 NULL，结构体写 `{0}`）；不要指望编译器替你清零局部变量。

<a id="c-double-free"></a><a id="c12"></a><a id="12"></a>
## C-12 双重释放与释放后使用

- 检测：自动检测（启发式，可能有假阳性）　严重度：error　规则 id：`c-double-free`
- 修复：free 之后立刻置 NULL：`free(p); p = NULL;`；所有权转移的函数用名字和注释写清楚。
