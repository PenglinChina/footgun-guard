# C++ · 7 条

> 本文件由 `node scripts/gen-docs.mjs` 从 `src/rules/` 生成，请勿手改。
> 改规则：编辑 `src/rules/cpp.js`；查单条：`npx footgun explain <rule-id>`。

| 编号 | 规则 | 检测方式 |
|---|---|---|
| CPP-1 | [野指针：delete 之后继续使用，或裸指针声明后未赋值就解引用](#cpp1) | 自动检测（启发式，可能有假阳性） |
| CPP-2 | [new 之后没有对应的 delete：每次执行都泄漏一块内存，delete[] 与 delete 用错还是未定义行为](#cpp2) | 自动检测（启发式，可能有假阳性） |
| CPP-3 | [迭代器失效：容器扩容或删除元素后继续使用旧迭代器，是未定义行为（可能读到已释放内存）](#cpp3) | 自动检测（启发式，可能有假阳性） |
| CPP-4 | [对象切片：派生类对象按值赋给基类，派生部分被切掉，之后调用的是基类实现](#cpp4) | 自动检测（启发式，可能有假阳性） |
| CPP-5 | [构造函数/析构函数中调用虚函数：不发生动态绑定，调用的是当前类那一版，派生类的重写不会被调用](#cpp5) | 自动检测（启发式，可能有假阳性） |
| CPP-6 | [返回局部变量的引用或指向临时对象的引用：调用方拿到的是已经销毁的对象](#cpp6) | 自动检测（启发式，可能有假阳性） |
| CPP-7 | [有符号整数溢出是未定义行为，编译器可以优化掉你的检查](#cpp7) | 仅人工判断（无检测器） |

---

<a id="cpp-wild-pointer"></a><a id="cpp1"></a><a id="1"></a>
## CPP-1 野指针：delete 之后继续使用，或裸指针声明后未赋值就解引用

- 检测：自动检测（启发式，可能有假阳性）　严重度：error　规则 id：`cpp-wild-pointer`
- 修复：delete 后立刻 `p = nullptr;`，指针在声明处就初始化（`T* p = nullptr;`）；能用 `std::unique_ptr` 就不要裸指针。

<a id="cpp-new-without-delete"></a><a id="cpp2"></a><a id="2"></a>
## CPP-2 new 之后没有对应的 delete：每次执行都泄漏一块内存，delete[] 与 delete 用错还是未定义行为

- 检测：自动检测（启发式，可能有假阳性）　严重度：warning　规则 id：`cpp-new-without-delete`
- 修复：用 `std::unique_ptr<T>` / `std::make_unique<T>` 持有；必须裸 new 时让所有权在一个对象的析构里释放，并在注释里写明谁释放。

<a id="cpp-iterator-invalidation"></a><a id="cpp3"></a><a id="3"></a>
## CPP-3 迭代器失效：容器扩容或删除元素后继续使用旧迭代器，是未定义行为（可能读到已释放内存）

- 检测：自动检测（启发式，可能有假阳性）　严重度：error　规则 id：`cpp-iterator-invalidation`
- 修复：扩容/删除后重新取迭代器；删除循环用 `it = v.erase(it)`，或先收集索引再删；遍历中不修改容器就先把修改攒起来。

<a id="cpp-object-slicing"></a><a id="cpp4"></a><a id="4"></a>
## CPP-4 对象切片：派生类对象按值赋给基类，派生部分被切掉，之后调用的是基类实现

- 检测：自动检测（启发式，可能有假阳性）　严重度：warning　规则 id：`cpp-object-slicing`
- 修复：用基类指针或引用（`Base&` / `Base*` / `std::unique_ptr<Base>`）持有派生对象；容器存 `std::unique_ptr<Base>` 而不是 `Base`。

<a id="cpp-virtual-call-in-ctor"></a><a id="cpp5"></a><a id="5"></a>
## CPP-5 构造函数/析构函数中调用虚函数：不发生动态绑定，调用的是当前类那一版，派生类的重写不会被调用

- 检测：自动检测（启发式，可能有假阳性）　严重度：error　规则 id：`cpp-virtual-call-in-ctor`
- 修复：把需要多态的初始化拆成显式的 `init()` 并在对象构造完成后调用；或用工厂函数 + 两段式构造。

<a id="cpp-dangling-reference-return"></a><a id="cpp6"></a><a id="6"></a>
## CPP-6 返回局部变量的引用或指向临时对象的引用：调用方拿到的是已经销毁的对象

- 检测：自动检测（启发式，可能有假阳性）　严重度：error　规则 id：`cpp-dangling-reference-return`
- 修复：按值返回（依赖 RVO/移动语义），或返回指向调用方提供/堆上对象的指针；`const T&` 只能绑定到生命周期够长的对象。

<a id="cpp-signed-overflow-ub"></a><a id="cpp7"></a><a id="7"></a>
## CPP-7 有符号整数溢出是未定义行为，编译器可以优化掉你的检查

- 检测：仅人工判断（无检测器）　严重度：error　规则 id：`cpp-signed-overflow-ub`
- 修复：用 `__builtin_add_overflow` / `__builtin_mul_overflow`、无符号运算或更宽的类型做检查，不要依赖 `if (a + b < a)`。
- 为什么没有检测器：这条需要读需求、读注释意图或核对真实 API 签名，文本扫描判不出来。按上面的判据人工过一遍。
