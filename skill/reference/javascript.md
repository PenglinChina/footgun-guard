# JavaScript/TypeScript · 8 条

> 本文件由 `node scripts/gen-docs.mjs` 从 `src/rules/` 生成，请勿手改。
> 改规则：编辑 `src/rules/javascript.js`；查单条：`npx footgun explain <rule-id>`。

| 编号 | 规则 | 检测方式 |
|---|---|---|
| JS-1 | [`var` 是函数作用域：循环里创建的回调共用同一个变量，调用时看到的是最终值](#js1) | 自动检测（写法即可判定） |
| JS-2 | [把 `obj.method` 当回调传出去会丢掉 this，调用时 this 变成 undefined 或全局对象](#js2) | 自动检测（启发式，可能有假阳性） |
| JS-3 | [`==` / `!=` 会做隐式类型转换，`0 == ""`、`[] == false` 都是 true](#js3) | 自动检测（写法即可判定） |
| JS-4 | [`typeof null === "object"`：typeof 通过之后直接访问属性会在 null 上抛 TypeError](#js4) | 自动检测（写法即可判定） |
| JS-5 | [`NaN === NaN` 永远为 false，任何与 NaN 的比较都不会按预期成立](#js5) | 自动检测（写法即可判定） |
| JS-6 | [`for...in` 遍历的是可枚举属性名（含原型链），拿到的是字符串下标而不是元素](#js6) | 自动检测（写法即可判定） |
| JS-7 | [`sort()` 不传比较函数时按字符串排序（10 排在 2 前面），而且原地修改数组](#js7) | 自动检测（写法即可判定） |
| JS-8 | [`setTimeout(fn, 0)` 不是立即执行，只是排到宏任务队列；紧跟其后的同步代码读不到回调的写入](#js8) | 自动检测（启发式，可能有假阳性） |

---

<a id="js-var-loop-closure"></a><a id="js1"></a><a id="1"></a>
## JS-1 `var` 是函数作用域：循环里创建的回调共用同一个变量，调用时看到的是最终值

- 检测：自动检测（写法即可判定）　严重度：error　规则 id：`js-var-loop-closure`
- 修复：把 `var` 换成 `let`/`const`（每次迭代一个绑定）；确实要 var 时用 IIFE 或 `.forEach` 传参固定当前值。

<a id="js-lost-this-binding"></a><a id="js2"></a><a id="2"></a>
## JS-2 把 `obj.method` 当回调传出去会丢掉 this，调用时 this 变成 undefined 或全局对象

- 检测：自动检测（启发式，可能有假阳性）　严重度：warning　规则 id：`js-lost-this-binding`
- 修复：传 `obj.method.bind(obj)`，或改成箭头函数 `(...args) => obj.method(...args)`。

<a id="js-loose-equality"></a><a id="js3"></a><a id="3"></a>
## JS-3 `==` / `!=` 会做隐式类型转换，`0 == ""`、`[] == false` 都是 true

- 检测：自动检测（写法即可判定）　严重度：warning　规则 id：`js-loose-equality`
- 修复：用 `===` / `!==`；只想同时判 null/undefined 时保留 `== null` 这一种合法写法。

<a id="js-typeof-null"></a><a id="js4"></a><a id="4"></a>
## JS-4 `typeof null === "object"`：typeof 通过之后直接访问属性会在 null 上抛 TypeError

- 检测：自动检测（写法即可判定）　严重度：error　规则 id：`js-typeof-null`
- 修复：加显式判空：`x !== null && typeof x === "object" && x.foo`，或统一用 `x?.foo` / `Object(x).foo`。

<a id="js-nan-comparison"></a><a id="js5"></a><a id="5"></a>
## JS-5 `NaN === NaN` 永远为 false，任何与 NaN 的比较都不会按预期成立

- 检测：自动检测（写法即可判定）　严重度：warning　规则 id：`js-nan-comparison`
- 修复：用 `Number.isNaN(x)` / `Number.isFinite(x)` 判断；需要“不等于 NaN”时写成 `!Number.isNaN(x)`。

<a id="js-forin-array"></a><a id="js6"></a><a id="6"></a>
## JS-6 `for...in` 遍历的是可枚举属性名（含原型链），拿到的是字符串下标而不是元素

- 检测：自动检测（写法即可判定）　严重度：warning　规则 id：`js-forin-array`
- 修复：数组用 `for...of` / `.forEach` / `.map`；要键值对用 `Object.entries()`，并考虑 `Object.hasOwn` 过滤。

<a id="js-sort-default"></a><a id="js7"></a><a id="7"></a>
## JS-7 `sort()` 不传比较函数时按字符串排序（10 排在 2 前面），而且原地修改数组

- 检测：自动检测（写法即可判定）　严重度：warning　规则 id：`js-sort-default`
- 修复：数字用 `arr.sort((a, b) => a - b)`；不想改原数组用 `[...arr].sort(...)` 或 `arr.toSorted(...)`。

<a id="js-settimeout-zero"></a><a id="js8"></a><a id="8"></a>
## JS-8 `setTimeout(fn, 0)` 不是立即执行，只是排到宏任务队列；紧跟其后的同步代码读不到回调的写入

- 检测：自动检测（启发式，可能有假阳性）　严重度：advisory　规则 id：`js-settimeout-zero`
- 修复：要顺序执行就把代码直接内联、用 `queueMicrotask`，或把后续逻辑放到回调/`await` 之后。
