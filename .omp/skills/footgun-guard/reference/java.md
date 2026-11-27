# Java · 8 条

> 本文件由 `node scripts/gen-docs.mjs` 从 `src/rules/` 生成，请勿手改。
> 改规则：编辑 `src/rules/java.js`；查单条：`npx footgun explain <rule-id>`。

| 编号 | 规则 | 检测方式 |
|---|---|---|
| JAVA-1 | [从 Map/包装类型取值直接赋给基本类型：null 时自动拆箱抛 NPE（可能）](#java1) | 自动检测（启发式，可能有假阳性） |
| JAVA-2 | [用 == 比较 String/包装类型比较的是引用；Integer 缓存 -128..127 会给出"看起来对"的结果](#java2) | 自动检测（写法即可判定） |
| JAVA-3 | [泛型擦除：运行时没有类型信息，instanceof T / new T[] / 重载区分都做不到](#java3) | 仅人工判断（无检测器） |
| JAVA-4 | [增强 for 遍历时改同一个集合的结构，下一次迭代抛 ConcurrentModificationException](#java4) | 自动检测（启发式，可能有假阳性） |
| JAVA-5 | [SimpleDateFormat 不是线程安全的：static 字段被所有线程共享时会解析错乱或抛异常（可能）](#java5) | 自动检测（启发式，可能有假阳性） |
| JAVA-6 | [equals 与 hashCode 不一致：对象放进 HashMap/HashSet 后"取不出来"](#java6) | 自动检测（启发式，可能有假阳性） |
| JAVA-7 | [空 catch 或过宽的 catch 把异常吞掉：失败被当成成功，排障时没有任何线索](#java7) | 自动检测（写法即可判定） |
| JAVA-8 | [Optional 误用：of(null) 立刻抛 NPE，get() 在空时抛 NoSuchElementException](#java8) | 自动检测（写法即可判定） |

---

<a id="java-autoboxing-npe"></a><a id="java1"></a><a id="1"></a>
## JAVA-1 从 Map/包装类型取值直接赋给基本类型：null 时自动拆箱抛 NPE（可能）

- 检测：自动检测（启发式，可能有假阳性）　严重度：error　规则 id：`java-autoboxing-npe`
- 修复：先留成包装类型再判空：`Integer v = map.get(k); if (v == null) { ... } int n = v;`；或 `map.getOrDefault(k, 0)`。

<a id="java-reference-equality"></a><a id="java2"></a><a id="2"></a>
## JAVA-2 用 == 比较 String/包装类型比较的是引用；Integer 缓存 -128..127 会给出"看起来对"的结果

- 检测：自动检测（写法即可判定）　严重度：error　规则 id：`java-reference-equality`
- 修复：值比较用 `a.equals(b)` 或 `Objects.equals(a, b)`；常量放左边可顺带防空。不要用 == 比较 String/包装类型，缓存边界外一定不等。

<a id="java-type-erasure"></a><a id="java3"></a><a id="3"></a>
## JAVA-3 泛型擦除：运行时没有类型信息，instanceof T / new T[] / 重载区分都做不到

- 检测：仅人工判断（无检测器）　严重度：advisory　规则 id：`java-type-erasure`
- 修复：把类型当成参数传：`Class<T> type` + `type.cast(x)` / `Array.newInstance(type, n)`；泛型重载改成不同方法名；需要在容器里判元素类型就存 `Class<?>` 或显式包装类。
- 为什么没有检测器：这条需要读需求、读注释意图或核对真实 API 签名，文本扫描判不出来。按上面的判据人工过一遍。

<a id="java-modify-collection-in-foreach"></a><a id="java4"></a><a id="4"></a>
## JAVA-4 增强 for 遍历时改同一个集合的结构，下一次迭代抛 ConcurrentModificationException

- 检测：自动检测（启发式，可能有假阳性）　严重度：error　规则 id：`java-modify-collection-in-foreach`
- 修复：用迭代器：`Iterator<T> it = list.iterator(); while (it.hasNext()) { if (bad(it.next())) it.remove(); }`；或 `list.removeIf(x -> bad(x));`，或先收集再 `removeAll`。

<a id="java-simpledateformat-not-threadsafe"></a><a id="java5"></a><a id="5"></a>
## JAVA-5 SimpleDateFormat 不是线程安全的：static 字段被所有线程共享时会解析错乱或抛异常（可能）

- 检测：自动检测（启发式，可能有假阳性）　严重度：warning　规则 id：`java-simpledateformat-not-threadsafe`
- 修复：改用 `DateTimeFormatter`（不可变、线程安全）；短期要么每次 new 一个局部变量，要么 `ThreadLocal<SimpleDateFormat>`，加锁会串行化。

<a id="java-equals-hashcode-mismatch"></a><a id="java6"></a><a id="6"></a>
## JAVA-6 equals 与 hashCode 不一致：对象放进 HashMap/HashSet 后"取不出来"

- 检测：自动检测（启发式，可能有假阳性）　严重度：warning　规则 id：`java-equals-hashcode-mismatch`
- 修复：两者一起覆写，且用同一组字段：`@Override public boolean equals(Object o) {...}` + `@Override public int hashCode() { return Objects.hash(a, b); }`（或交给 IDE/Lombok/record）。

<a id="java-empty-or-broad-catch"></a><a id="java7"></a><a id="7"></a>
## JAVA-7 空 catch 或过宽的 catch 把异常吞掉：失败被当成成功，排障时没有任何线索

- 检测：自动检测（写法即可判定）　严重度：warning　规则 id：`java-empty-or-broad-catch`
- 修复：至少往上抛：`catch (Exception e) { throw new IllegalStateException("...", e); }`；只捕具体类型，确实要忽略就在 catch 里写清理由并留日志。

<a id="java-optional-misuse"></a><a id="java8"></a><a id="8"></a>
## JAVA-8 Optional 误用：of(null) 立刻抛 NPE，get() 在空时抛 NoSuchElementException

- 检测：自动检测（写法即可判定）　严重度：error　规则 id：`java-optional-misuse`
- 修复：可能为空用 `Optional.ofNullable(x)`；取值用 `orElse` / `orElseGet` / `orElseThrow` / `ifPresent`，不要直接 `get()`。
