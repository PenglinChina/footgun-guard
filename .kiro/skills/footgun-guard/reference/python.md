# Python · 7 条

> 本文件由 `node scripts/gen-docs.mjs` 从 `src/rules/` 生成，请勿手改。
> 改规则：编辑 `src/rules/python.js`；查单条：`npx footgun explain <rule-id>`。

| 编号 | 规则 | 检测方式 |
|---|---|---|
| PY-1 | [可变默认参数在函数定义时只求值一次，所有调用共享同一个 list/dict/set](#py1) | 自动检测（写法即可判定） |
| PY-2 | [闭包晚绑定：循环里创建的函数捕获的是变量本身，调用时都看到最后一次的值](#py2) | 自动检测（启发式，可能有假阳性） |
| PY-3 | [`is` 比较的是对象身份，与字符串/数字字面量比较的结果依赖实现细节，随时可能变](#py3) | 自动检测（写法即可判定） |
| PY-4 | [遍历列表的同时增删元素，会跳过元素或抛出 IndexError / RuntimeError](#py4) | 自动检测（启发式，可能有假阳性） |
| PY-5 | [迭代 dict 的同时增删键，Python 3 会抛 "dictionary changed size during iteration"](#py5) | 自动检测（启发式，可能有假阳性） |
| PY-6 | [类体里直接赋的可变属性是类属性，所有实例共享同一份 list/dict/set](#py6) | 自动检测（启发式，可能有假阳性） |
| PY-7 | [浮点字面量用 == / != 比较不可靠（0.1 + 0.2 != 0.3），二进制表示决定了结果](#py7) | 自动检测（启发式，可能有假阳性） |

---

<a id="python-mutable-default"></a><a id="py1"></a><a id="python1"></a><a id="1"></a>
## PY-1 可变默认参数在函数定义时只求值一次，所有调用共享同一个 list/dict/set

- 检测：自动检测（写法即可判定）　严重度：error　规则 id：`python-mutable-default`
- 修复：默认值写 None，函数体里 `if x is None: x = []`；确实要默认值时用不可变值（None、()、frozenset）。

<a id="python-late-binding-closure"></a><a id="py2"></a><a id="python2"></a><a id="2"></a>
## PY-2 闭包晚绑定：循环里创建的函数捕获的是变量本身，调用时都看到最后一次的值

- 检测：自动检测（启发式，可能有假阳性）　严重度：warning　规则 id：`python-late-binding-closure`
- 修复：用默认参数把当前值固定下来：`lambda i=i: i`，或 `functools.partial(fn, i)`；内层 def 同理 `def f(i=i): ...`。

<a id="python-is-literal-compare"></a><a id="py3"></a><a id="python3"></a><a id="3"></a>
## PY-3 `is` 比较的是对象身份，与字符串/数字字面量比较的结果依赖实现细节，随时可能变

- 检测：自动检测（写法即可判定）　严重度：warning　规则 id：`python-is-literal-compare`
- 修复：值比较用 `==` / `!=`；只有 None、True、False 才用 `is`。

<a id="python-mutate-list-while-iterating"></a><a id="py4"></a><a id="python4"></a><a id="4"></a>
## PY-4 遍历列表的同时增删元素，会跳过元素或抛出 IndexError / RuntimeError

- 检测：自动检测（启发式，可能有假阳性）　严重度：error　规则 id：`python-mutate-list-while-iterating`
- 修复：遍历副本（`for x in items[:]`）或在循环后统一过滤/重建列表（`items = [x for x in items if ...]`）。

<a id="python-mutate-dict-while-iterating"></a><a id="py5"></a><a id="python5"></a><a id="5"></a>
## PY-5 迭代 dict 的同时增删键，Python 3 会抛 "dictionary changed size during iteration"

- 检测：自动检测（启发式，可能有假阳性）　严重度：error　规则 id：`python-mutate-dict-while-iterating`
- 修复：遍历 `list(d)` / `d.copy()` 再改，或先把要改的键收集起来，循环结束后统一修改。

<a id="python-mutable-class-attr"></a><a id="py6"></a><a id="python6"></a><a id="6"></a>
## PY-6 类体里直接赋的可变属性是类属性，所有实例共享同一份 list/dict/set

- 检测：自动检测（启发式，可能有假阳性）　严重度：warning　规则 id：`python-mutable-class-attr`
- 修复：在 `__init__` 里赋 `self.x = []`；确实要共享时写明是类级缓存，并考虑线程安全。

<a id="python-float-equality"></a><a id="py7"></a><a id="python7"></a><a id="7"></a>
## PY-7 浮点字面量用 == / != 比较不可靠（0.1 + 0.2 != 0.3），二进制表示决定了结果

- 检测：自动检测（启发式，可能有假阳性）　严重度：warning　规则 id：`python-float-equality`
- 修复：用 `math.isclose(a, b)` / `pytest.approx`，或改用 Decimal/整数（分、毫秒）做精确比较。
