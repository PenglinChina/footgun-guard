# 共通 5 条

这 5 条对任何语言都成立。其中 4 条没有检测器——检测器只能读文本，而这 4 条需要读需求、读注释意图、核对真实 API 签名。所以它们的防线在这里，不在 `detect` 里。

<a id="共通1"></a>
## 共通1 幻觉 API

模型会写出"看起来完全合理"的调用：函数确实存在，但参数顺序反了；或者方法名对，但属于 v2 且 v3 已改签名；或者干脆是从别的语言借来的名字（把 Python 的 `sorted()` 写成 JS 的 `arr.sorted()`，把 Go 的 `err != nil` 写成 `err.isNil()`）。

**判据**：这个标识符我第一次见，还是我在本地见过？

**做法**

- 用第三方库前，在本地找到真实签名：`node_modules/<pkg>/*.d.ts`、site-packages 里的 `.pyi` 或源码、`go doc`、`cargo doc --no-deps`、JDK/Mono 的反编译结果。
- 判断版本：先看 `package.json` / `pyproject.toml` / `go.mod` / `.csproj` / `pom.xml` 里锁的版本，再去查该版本的方法签名，不要查最新的。
- 参数顺序不确定时，用具名参数（C#/Python/Kotlin）或显式局部变量，把顺序错误变成类型错误。
- 实在查不到：不要猜。用你确认过的最小 API 组合，把不确定的部分写进注释并在回复里说明"未验证"。

**反例**：`json.loads(text, strict=True)` 写成 `json.loads(text, True)`——位置参数在 CPython 里是 `s, cls`，`True` 会被当成 `cls`，运行时报 `TypeError`，而代码看着"没问题"。

<a id="共通2"></a>
## 共通2 过时 API 的"正确使用"

能编译、能跑、能通过测试，但语义已经被取代或将在下个版本移除。这类代码最危险的地方是它**不会立刻报错**，而是半年后在升级时爆炸。

`detect` 覆盖了一张高精度表（`common-deprecated-api`）：`document.write`、`substr`、`escape`、`datetime.utcnow()`、`imp`、`new Integer(...)`、`Thread.stop`、`WebClient`、`ioutil`、`mem::uninitialized`、`try!` 等。表外的条目靠你判断。

**判据**：这个 API 在官方文档里有没有 "deprecated since / will be removed"？

**做法**：确认目标版本真的提供了替代品再迁移；迁移后跑一次该库的弃用告警（`-Wdeprecated`、`@Deprecated`、`#pragma warning`）。

<a id="共通3"></a>
## 共通3 伪安全的防御代码

看起来在防御，实际拦不住它声称要拦的东西。这是最容易被 review 放过的一类，因为"多了几行防御"读起来像是负责。

**典型形态**

```c
// 反例：检查了指针，但没改变控制流，下面照样解引用
if (p == NULL) {
    log_warn("p is NULL");   /* 只记日志，然后继续 */
}
p->field = 1;
```

```python
# 反例：捕获后吞掉，调用方以为成功了
try:
    write_config(path)
except OSError:
    pass
```

```java
// 反例：catch 后只打印，返回一个"看起来正常"的空值
try { return parse(s); } catch (Exception e) { e.printStackTrace(); }
return null;
```

**三条判据**

1. 这个检查失败时，控制流改变了吗（返回错误 / 抛出 / 提前退出 / 走降级路径）？
2. 失败信息有人能看到吗（日志不是"有人看到"，除非它被监控）？
3. 它检查的条件，和它保护的操作用的是同一个东西吗（`if (p) ... p->x` 是；`if (p != NULL && p->x)` 里 `p->x` 才是真检查）？

**反例的镜子**：把 `if` 删掉，程序行为会变吗？如果不会，这个 `if` 不存在防御作用。

<a id="共通4"></a>
## 共通4 边界条件的"合理省略"

注释说"这里处理了空数组"，代码里没有对应分支。或者函数名叫 `safeDiv`，除数为 0 时返回 `Infinity`。

**判据**：注释/文档里提到的每一个边界，能不能在下面 20 行内指出对应的分支？

**做法**

- 写注释时把"处理了什么"写成可验证的句子：`/* len == 0 返回 NULL */`——然后确保每个词都在代码里有对应。
- 反向检查也成立：代码里每个提前返回，都该有一句注释说明它防的是什么；没有就说明它可能是死代码。
- 不许用"调用方保证"来省略边界，除非那个保证在同一份 diff 里被写出来（`assert`、类型、或调用点的检查）。

<a id="共通5"></a>
## 共通5 测试与实现同源偏差

测试不是需求的证据，而是实现的回声。它永远绿，也永远不会告诉你实现错了。

**典型形态**

```python
# 反例：用实现算期望值
result = parse(text)
assert result == parse(text)          # 恒真

# 反例：复制了实现的分支结构
if len(text) > 3:
    assert parse(text) == (text[:2], text[2:])
else:
    assert parse(text) is None
```

**做法**

- 期望值从需求里手写下来，写死成字面量：`assert parse("ab:cd") == ("ab", "cd")`。
- 至少有一个用例来自"需求文档/用户描述"的原始例子，而不是你构造的。
- 边界用例要写成"需求说什么"，不是"代码现在这么做了"：`parse("")` 该返回什么，去问需求，不要跑一遍看结果再抄。
- 变异自检：故意把实现改错一行，测试应该变红。不红就说明它是回声。

**审查时的快速判据**：测试里出现了被测函数的调用结果作为期望值、或者测试的 `if` 结构和实现一一对应——就是同源偏差。
