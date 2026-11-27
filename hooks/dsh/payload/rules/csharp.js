import { hits } from '../engine/context.js';

// GuardList · C# 12 条。
// 其中 11 条能在语法层判定；P/Invoke 的封送假设取决于原生签名和 [StructLayout]，
// 托管侧文本里没有这些信息，硬套正则会制造假阳性，所以诚实地留在 manual。

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// 从 openAt 所在的 ( [ { 找配对的收括号下标；找不到返回 -1。
function matchBracket(text, openAt) {
  const open = text[openAt];
  const close = { '(': ')', '[': ']', '{': '}' }[open];
  if (!close) return -1;
  let depth = 0;
  for (let i = openAt; i < text.length; i++) {
    if (text[i] === open) depth += 1;
    else if (text[i] === close) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

// masked 文本的绝对下标 → 1 基行列；masked 长度与原文一致，行号可直接用。
function pos(text, at) {
  const before = text.slice(0, at);
  return { line: before.split('\n').length, col: at - before.lastIndexOf('\n') };
}

const snip = (ctx, line) => (ctx.lines[line - 1] || '').trim().slice(0, 200);

function hitAt(ctx, at) {
  const p = pos(ctx.masked, at);
  return { line: p.line, col: p.col, snippet: snip(ctx, p.line) };
}

// start 指向 ')' 之后：返回循环体/语句体的 [from, to)。
function bodyRange(text, start) {
  let i = start;
  while (i < text.length && /\s/.test(text[i])) i += 1;
  if (text[i] === '{') {
    const close = matchBracket(text, i);
    return { from: i, to: close === -1 ? text.length : close + 1 };
  }
  let depth = 0;
  for (let j = i; j < text.length; j += 1) {
    const c = text[j];
    if (c === '(' || c === '[') depth += 1;
    else if (c === ')' || c === ']') depth -= 1;
    else if (c === ';' && depth <= 0) return { from: i, to: j + 1 };
  }
  return { from: i, to: text.length };
}

// `=>` 之后那一段表达式/语句块的范围；到顶层的 , ; ) } 为止。
function lambdaRange(text, from) {
  let i = from;
  while (i < text.length && /\s/.test(text[i])) i += 1;
  if (text[i] === '{') {
    const close = matchBracket(text, i);
    return { from: i, to: close === -1 ? text.length : close + 1 };
  }
  let depth = 0;
  for (let j = i; j < text.length; j += 1) {
    const c = text[j];
    if (c === '(' || c === '[') depth += 1;
    else if (c === ')' || c === ']') {
      if (depth === 0) return { from: i, to: j };
      depth -= 1;
    } else if ((c === ',' || c === ';' || c === '}') && depth === 0) {
      return { from: i, to: j };
    }
  }
  return { from: i, to: text.length };
}

// 循环体里是否有委托捕获了这个变量名。只看 lambda / delegate 自己的体，
// 避免把 lambda 之后无关语句里的同名变量算进来。
function capturesName(text, name) {
  const word = new RegExp(`\\b${esc(name)}\\b`);
  const re = /=>|delegate\b/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    let range;
    if (m[0] === 'delegate') {
      const brace = text.indexOf('{', m.index);
      if (brace === -1) continue;
      const end = matchBracket(text, brace);
      range = { from: brace, to: end === -1 ? text.length : end + 1 };
    } else {
      range = lambdaRange(text, m.index + 2);
    }
    if (word.test(text.slice(range.from, range.to))) return true;
  }
  return false;
}

// '(' 起的参数列表：raw 保留原文（用来查 StringComparison 之类），args 按顶层逗号切开。
function argList(text, openAt) {
  const close = matchBracket(text, openAt);
  if (close === -1) return null;
  const raw = text.slice(openAt + 1, close);
  const args = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < raw.length; i += 1) {
    const c = raw[i];
    if (c === '(' || c === '[' || c === '{') depth += 1;
    else if (c === ')' || c === ']' || c === '}') depth -= 1;
    else if (c === ',' && depth === 0) {
      args.push(raw.slice(start, i));
      start = i + 1;
    }
  }
  args.push(raw.slice(start));
  return { raw, args };
}

// 只收"创建即持有非托管/网络/句柄资源、业内默认用 using 包住"的类型。
const DISPOSABLE = new Set([
  'SqlConnection', 'SqlCommand', 'SqlDataReader', 'SqlDataAdapter',
  'FileStream', 'StreamReader', 'StreamWriter', 'BinaryReader', 'BinaryWriter',
  'HttpClient', 'TcpClient', 'TcpListener', 'UdpClient', 'NetworkStream',
  'GZipStream', 'DeflateStream', 'FileSystemWatcher', 'Process',
  'SemaphoreSlim', 'CancellationTokenSource', 'Mutex', 'EventWaitHandle',
  'RegistryKey', 'MailMessage', 'SmtpClient',
]);

export const rules = [
  {
    id: 'csharp-closure-loop-variable',
    listNo: 'CS-1',
    lang: 'csharp',
    tier: 'heuristic',
    severity: 'error',
    title: '闭包捕获 for 循环变量：所有委托/线程看到的都是循环结束时的最终值',
    fix: '把值拷进循环体内的局部变量再捕获：`for (int i = 0; ...) { int copy = i; actions.Add(() => Use(copy)); }`；或改用 `foreach`（C# 5 起每次迭代都是新变量）。',
    ref: 'reference/csharp.md#c1',
    detect(ctx) {
      const out = [];
      const re = /\bfor\s*\(\s*(?:int|long|uint|var)\s+([A-Za-z_]\w*)\s*=/g;
      let m;
      while ((m = re.exec(ctx.masked)) !== null) {
        const name = m[1];
        const open = ctx.masked.indexOf('(', m.index);
        const close = open === -1 ? -1 : matchBracket(ctx.masked, open);
        if (close === -1) continue;
        const body = bodyRange(ctx.masked, close + 1);
        if (!capturesName(ctx.masked.slice(body.from, body.to), name)) continue;
        const at = hitAt(ctx, m.index);
        out.push({ ...at, snippet: `for 变量 ${name} 被 lambda 捕获 :: ${at.snippet}` });
      }
      return out;
    },
  },
  {
    id: 'csharp-linq-deferred-execution',
    listNo: 'CS-2',
    lang: 'csharp',
    tier: 'heuristic',
    severity: 'warning',
    title: 'LINQ 延迟执行被多次枚举：同一个查询在不同时间点给出不同结果',
    fix: '确实要重复遍历就物化一次：`var list = query.ToList();`；只遍历一次就把它写在 foreach 里，别存成中间变量。',
    ref: 'reference/csharp.md#c2',
    detect(ctx) {
      const out = [];

      // （a）同一个 IEnumerable 变量被两处以上消费（foreach / ToList / Count ...）
      const consumers = (name) => {
        const n = esc(name);
        const patterns = [
          `\\bforeach\\s*\\([^)]*\\bin\\s+(?:this\\s*\\.\\s*)?${n}\\s*\\)`,
          `\\b${n}\\s*\\.\\s*(?:ToList|ToArray|ToDictionary|ToHashSet|Count|LongCount|Any|All|First|FirstOrDefault|Single|SingleOrDefault|Last|LastOrDefault|Sum|Average|Min|Max|ElementAt|Contains|Where|Select|Aggregate|Distinct|OrderBy|GroupBy)\\s*\\(`,
        ];
        let count = 0;
        for (const p of patterns) count += [...ctx.masked.matchAll(new RegExp(p, 'g'))].length;
        return count;
      };
      for (const m of ctx.masked.matchAll(/\bIEnumerable\s*<[^;{}]*?>\s+([A-Za-z_]\w*)\s*=/g)) {
        const name = m[1];
        const n = consumers(name);
        if (n < 2) continue;
        const at = hitAt(ctx, m.index);
        out.push({ ...at, snippet: `${name} 是被消费 ${n} 次的延迟查询 :: ${at.snippet}` });
      }

      // 惯用写法是 `var query = items.Where(...)`，类型推断掉了 IEnumerable。
      // 结尾已经 ToList()/ToArray() 的已经物化，不算延迟执行。
      const lazyOps = /\.\s*(?:Where|Select|SelectMany|OrderBy|OrderByDescending|ThenBy|GroupBy|Take|Skip|Distinct|Reverse|Concat|AsEnumerable|Cast|OfType)\s*\(/;
      const materialized = /\.\s*To(?:List|Array|Dictionary|HashSet|Lookup)\s*\(\s*\)\s*$/;
      for (const m of ctx.masked.matchAll(/\bvar\s+([A-Za-z_]\w*)\s*=([^;]*);/g)) {
        const name = m[1];
        const rhs = m[2].trim();
        if (!lazyOps.test(rhs) || materialized.test(rhs)) continue;
        const n = consumers(name);
        if (n < 2) continue;
        const at = hitAt(ctx, m.index);
        out.push({ ...at, snippet: `${name} 是未物化的延迟查询，被消费 ${n} 次 :: ${at.snippet}` });
      }

      // （b）返回 IEnumerable 的查询方法被调用两次：两次调用就是两次执行
      for (const d of ctx.masked.matchAll(/\bIEnumerable\s*<[^;{}]*?>\s+([A-Za-z_]\w*)\s*\(/g)) {
        const name = d[1];
        const defAt = d.index + d[0].lastIndexOf(name);
        const calls = [];
        const re = new RegExp(`(?<![\\w.])${esc(name)}\\s*\\(`, 'g');
        let c;
        while ((c = re.exec(ctx.masked)) !== null) {
          if (c.index === defAt) continue;
          calls.push(c.index);
        }
        if (calls.length < 2) continue;
        const at = hitAt(ctx, calls[1]);
        out.push({ ...at, snippet: `${name}() 返回延迟查询，被调用 ${calls.length} 次 :: ${at.snippet}` });
      }
      return out;
    },
  },
  {
    id: 'csharp-async-sync-block',
    listNo: 'CS-3',
    lang: 'csharp',
    tier: 'mechanical',
    severity: 'error',
    title: 'async 方法里同步阻塞：.Result / .Wait() 在同步上下文下直接死锁',
    fix: '一路 await 到底：`var value = await task;`。真要在同步方法里等，用 `task.GetAwaiter().GetResult()` 并确认没有同步上下文。',
    ref: 'reference/csharp.md#c3',
    detect(ctx) {
      const out = [];
      for (const h of hits(ctx, /\.\s*Result\b/)) {
        out.push({ line: h.line, col: h.col, snippet: `同步阻塞等 .Result :: ${h.snippet}` });
      }
      for (const h of hits(ctx, /\.\s*Wait\s*\(\s*\)/)) {
        out.push({ line: h.line, col: h.col, snippet: `同步阻塞等 .Wait() :: ${h.snippet}` });
      }
      return out;
    },
  },
  {
    id: 'csharp-rethrow-ex',
    listNo: 'CS-4',
    lang: 'csharp',
    tier: 'mechanical',
    severity: 'warning',
    title: '`throw ex;` 把堆栈跟踪重置到这一行，原始出错位置永久丢失',
    fix: '重抛什么都不写：`catch (Exception ex) { Log(ex); throw; }`；要换类型就包一层：`throw new XException("...", ex);`。',
    ref: 'reference/csharp.md#c4',
    detect(ctx) {
      const caught = new Set();
      for (const m of ctx.masked.matchAll(/\bcatch\s*\(\s*[\w.$<>,\s[\]]*?([A-Za-z_]\w*)\s*\)/g)) {
        caught.add(m[1]);
      }
      if (!caught.size) return [];
      const out = [];
      for (const h of hits(ctx, /\bthrow\s+([A-Za-z_]\w*)\s*;/)) {
        if (!caught.has(h.match[1])) continue;
        out.push({ line: h.line, col: h.col, snippet: `throw ${h.match[1]} 重置堆栈 :: ${h.snippet}` });
      }
      return out;
    },
  },
  {
    id: 'csharp-event-lambda-unsubscribe',
    listNo: 'CS-5',
    lang: 'csharp',
    tier: 'heuristic',
    severity: 'warning',
    title: '用 lambda 订阅事件后无法取消，发布者会一直强引用订阅者',
    fix: '把处理函数存成字段或具名方法，订阅/退订用同一个引用：`Handler h = (s, e) => ...; src.Changed += h; src.Changed -= h;`；或用弱事件模式。',
    ref: 'reference/csharp.md#c5',
    detect(ctx) {
      const out = [];
      const re = /\b([A-Za-z_]\w*(?:\s*\.\s*[A-Za-z_]\w*)*)\s*\+=\s*(?:async\s+)?(?:\([^()]*\)\s*=>|delegate\b)/g;
      let m;
      while ((m = re.exec(ctx.masked)) !== null) {
        const target = m[1].replace(/\s+/g, '');
        const last = target.slice(target.lastIndexOf('.') + 1);
        const minus = new RegExp(`\\b${esc(last)}\\s*-=`);
        if (minus.test(ctx.masked)) continue;
        const at = hitAt(ctx, m.index);
        out.push({ ...at, snippet: `${target} += lambda 且全文件没有 -= :: ${at.snippet}` });
      }
      return out;
    },
  },
  {
    id: 'csharp-nrt-not-enforced',
    listNo: 'CS-6',
    lang: 'csharp',
    tier: 'heuristic',
    severity: 'warning',
    title: '可空引用类型只是警告：默认关着，或写 #nullable disable 把 NRT 关掉',
    fix: '项目级打开：`<Nullable>enable</Nullable>`；把警告当错误：`<WarningsAsErrors>nullable</WarningsAsErrors>`；不要用 `#nullable disable` 局部关掉。',
    ref: 'reference/csharp.md#c6',
    detect(ctx) {
      const out = [];
      // 整个 .csproj 被送进来时（扩展名没在 lang 表里，通常由上层过滤）才看 <Nullable>。
      if (/<Project\b/i.test(ctx.masked)) {
        const off = /<Nullable>\s*(?:disable|annotations)\s*<\/Nullable>/i.exec(ctx.masked);
        if (off) {
          const at = hitAt(ctx, off.index);
          out.push({ ...at, snippet: `csproj 里 <Nullable>${off[0].replace(/<[^>]*>/g, '').trim()}</Nullable> :: ${at.snippet}` });
        } else if (!/<Nullable>/i.test(ctx.masked)) {
          out.push({ line: 1, col: 1, snippet: `csproj 没有声明 <Nullable>，NRT 默认关闭 :: ${snip(ctx, 1)}` });
        }
      }
      for (const h of hits(ctx, /#nullable\s+disable\b/)) {
        out.push({ line: h.line, col: h.col, snippet: `#nullable disable 关掉了 NRT 检查 :: ${h.snippet}` });
      }
      return out;
    },
  },
  {
    id: 'csharp-lock-this-and-await',
    listNo: 'CS-7',
    lang: 'csharp',
    tier: 'mechanical',
    severity: 'warning',
    title: 'lock(this) 把锁暴露给外部；lock 块里 await 会释放锁再死锁',
    fix: '用私有的 `private readonly object _gate = new object();` 当锁；要等待就先把数据取出来，出了 lock 再 `await`。',
    ref: 'reference/csharp.md#c7',
    detect(ctx) {
      const out = [];
      for (const h of hits(ctx, /\block\s*\(\s*this\s*\)/)) {
        out.push({ line: h.line, col: h.col, snippet: `lock(this)：外部代码可以锁同一个对象 :: ${h.snippet}` });
      }
      const re = /\block\s*\(/g;
      let m;
      while ((m = re.exec(ctx.masked)) !== null) {
        const open = m.index + m[0].length - 1;
        const close = matchBracket(ctx.masked, open);
        if (close === -1) continue;
        const body = bodyRange(ctx.masked, close + 1);
        const text = ctx.masked.slice(body.from, body.to);
        const aw = /\bawait\b/.exec(text);
        if (!aw) continue;
        const at = hitAt(ctx, body.from + aw.index);
        out.push({ ...at, snippet: `lock 块内出现 await :: ${at.snippet}` });
      }
      return out;
    },
  },
  {
    id: 'csharp-struct-mutation-lost',
    listNo: 'CS-8',
    lang: 'csharp',
    tier: 'heuristic',
    severity: 'warning',
    title: 'struct 是值类型：foreach 变量或 lambda 参数只是副本，改它不会改集合（可能）',
    fix: '下标写回：`for (int i = 0; i < pts.Count; i++) pts[i] = new Point(...);`；或让元素变 class；C# 7.2 起可用 `foreach (ref var p in span)`。',
    ref: 'reference/csharp.md#c8',
    detect(ctx) {
      const out = [];
      const structs = new Set();
      for (const m of ctx.masked.matchAll(/\bstruct\s+([A-Za-z_]\w*)/g)) structs.add(m[1]);
      if (!structs.size) return out;

      // 只有"元素类型在本文件里能确认是 struct"的集合才进入检查，普通 class 集合不报。
      const colls = new Map();
      for (const s of structs) {
        const n = esc(s);
        const generic = new RegExp(
          `\\b(?:List|IList|IEnumerable|IReadOnlyList|ICollection|IReadOnlyCollection|HashSet|Queue|Stack|LinkedList)\\s*<\\s*${n}\\s*>\\s+([A-Za-z_]\\w*)\\s*[=;)]`,
          'g',
        );
        for (const m of ctx.masked.matchAll(generic)) colls.set(m[1], s);
        // 惯用写法：`var points = new List<Point>();`，泛型参数在 new 那一侧。
        const inferred = new RegExp(
          `\\bvar\\s+([A-Za-z_]\\w*)\\s*=\\s*new\\s+(?:List|IList|IEnumerable|IReadOnlyList|ICollection|IReadOnlyCollection|HashSet|Queue|Stack|LinkedList)\\s*<\\s*${n}\\s*>\\s*\\(\\s*\\)`,
          'g',
        );
        for (const m of ctx.masked.matchAll(inferred)) colls.set(m[1], s);
        const array = new RegExp(`\\b${n}\\s*\\[\\s*\\]\\s+([A-Za-z_]\\w*)\\s*[=;)]`, 'g');
        for (const m of ctx.masked.matchAll(array)) colls.set(m[1], s);
      }
      if (!colls.size) return out;

      const write = (name) =>
        new RegExp(`\\b${esc(name)}\\s*\\.\\s*[A-Za-z_]\\w*\\s*(?:=(?!=)|\\+=|-=|\\+\\+|--)`);

      for (const [coll, structName] of colls) {
        const loop = new RegExp(
          `\\bforeach\\s*\\(\\s*(?:var|${esc(structName)})\\s+([A-Za-z_]\\w*)\\s+in\\s+(?:this\\s*\\.\\s*)?${esc(coll)}\\s*\\)`,
          'g',
        );
        let m;
        while ((m = loop.exec(ctx.masked)) !== null) {
          const item = m[1];
          const open = ctx.masked.indexOf('(', m.index);
          const close = open === -1 ? -1 : matchBracket(ctx.masked, open);
          if (close === -1) continue;
          const body = bodyRange(ctx.masked, close + 1);
          const w = write(item).exec(ctx.masked.slice(body.from, body.to));
          if (!w) continue;
          const at = hitAt(ctx, body.from + w.index);
          out.push({ ...at, snippet: `foreach 变量 ${item} 是 struct 副本，写不回 ${coll} :: ${at.snippet}` });
        }
        // List<T>.ForEach(p => p.X = ...) 是同一个坑：lambda 参数同样是副本。
        const fe = new RegExp(`\\b${esc(coll)}\\s*\\.\\s*ForEach\\s*\\(\\s*([A-Za-z_]\\w*)\\s*=>`, 'g');
        while ((m = fe.exec(ctx.masked)) !== null) {
          const item = m[1];
          const arrow = m.index + m[0].lastIndexOf('=>');
          const range = lambdaRange(ctx.masked, arrow + 2);
          const w = write(item).exec(ctx.masked.slice(range.from, range.to));
          if (!w) continue;
          const at = hitAt(ctx, range.from + w.index);
          out.push({ ...at, snippet: `ForEach 的 ${item} 是 struct 副本，写不回 ${coll} :: ${at.snippet}` });
        }
      }
      return out;
    },
  },
  {
    id: 'csharp-culture-sensitive-string',
    listNo: 'CS-9',
    lang: 'csharp',
    tier: 'heuristic',
    severity: 'warning',
    title: '字符串比较默认按当前文化：同一份数据在不同机器上得出不同结果',
    fix: '比较一律显式指定：`string.Equals(a, b, StringComparison.Ordinal)`、`a.StartsWith(prefix, StringComparison.Ordinal)`、`a.IndexOf(x, StringComparison.Ordinal)`。',
    ref: 'reference/csharp.md#c9',
    detect(ctx) {
      const out = [];

      // string.Compare(a, b)：不带 StringComparison / CultureInfo 就是当前文化。
      for (const m of ctx.masked.matchAll(/\bstring\s*\.\s*Compare\s*\(/g)) {
        const open = m.index + m[0].length - 1;
        const list = argList(ctx.masked, open);
        if (!list) continue;
        if (/StringComparison|CultureInfo/.test(list.raw)) continue;
        const at = hitAt(ctx, m.index);
        out.push({ ...at, snippet: `string.Compare 没指定 StringComparison/CultureInfo :: ${at.snippet}` });
      }

      // 先 ToLower()/ToUpper() 再比较：仍然是文化相关，而且多了两次分配。
      for (const h of hits(
        ctx,
        /\.\s*To(?:Lower|Upper)\s*\(\s*\)\s*(?:==|!=)|(?:==|!=)\s*[^;]*?\.\s*To(?:Lower|Upper)\s*\(\s*\)/,
      )) {
        out.push({ line: h.line, col: h.col, snippet: `ToLower/ToUpper 之后比较，没解决文化问题 :: ${h.snippet}` });
      }

      // StartsWith/EndsWith 没有 char 重载，不指定 StringComparison 就是文化比较。
      for (const m of ctx.masked.matchAll(/\.\s*(?:StartsWith|EndsWith)\s*\(/g)) {
        const open = m.index + m[0].length - 1;
        const list = argList(ctx.masked, open);
        if (!list) continue;
        if (/StringComparison|CultureInfo/.test(list.raw)) continue;
        const at = hitAt(ctx, m.index);
        out.push({ ...at, snippet: `StartsWith/EndsWith 没指定 StringComparison :: ${at.snippet}` });
      }

      // IndexOf：只有单个 string 参数的重载是文化相关的；char 重载和带 index 的重载是序数比较。
      const stringVars = new Set();
      for (const m of ctx.masked.matchAll(/\b(?:System\s*\.\s*)?String\s+([A-Za-z_]\w*)\s*(?:=|;|,|\)|:)/g)) {
        stringVars.add(m[1]);
      }
      for (const m of ctx.masked.matchAll(/\.\s*(?:IndexOf|LastIndexOf)\s*\(/g)) {
        const open = m.index + m[0].length - 1;
        const list = argList(ctx.masked, open);
        if (!list || list.raw === '' || list.args.length !== 1) continue;
        const arg = list.args[0].trim();
        // 空的参数说明原文是字符串字面量（已被 mask 成空格）；变量则要求本文件里确认是 string。
        if (arg !== '' && !stringVars.has(arg)) continue;
        const at = hitAt(ctx, m.index);
        out.push({ ...at, snippet: `IndexOf 单字符串参数是文化比较 :: ${at.snippet}` });
      }
      return out;
    },
  },
  {
    id: 'csharp-idisposable-not-disposed',
    listNo: 'CS-10',
    lang: 'csharp',
    tier: 'heuristic',
    severity: 'warning',
    title: 'IDisposable 只靠 GC 兜底：句柄/连接占用到终结器才释放，进程可能先耗尽',
    fix: '`using var x = new ...;` 或 `using (var x = new ...) { }`；字段则由类的 Dispose 负责，并把类本身实现成 IDisposable。',
    ref: 'reference/csharp.md#c10',
    detect(ctx) {
      const out = [];
      const types = [...DISPOSABLE].join('|');
      const re = new RegExp(`\\bnew\\s+(${types})\\s*\\(`, 'g');
      let m;
      while ((m = re.exec(ctx.masked)) !== null) {
        // 只看当前语句（从上一个 ; { } 到 new），避免把别处的 using/return 算进来。
        const stmtStart = Math.max(
          ctx.masked.lastIndexOf(';', m.index - 1),
          ctx.masked.lastIndexOf('{', m.index - 1),
          ctx.masked.lastIndexOf('}', m.index - 1),
        );
        const prefix = ctx.masked.slice(stmtStart + 1, m.index);
        if (/\busing\b/.test(prefix)) continue;
        if (/\breturn\b|=>/.test(prefix)) continue;
        if (/\b(?:private|public|protected|internal|static|readonly)\b/.test(prefix)) continue;
        const assign = /([A-Za-z_]\w*)\s*=\s*$/.exec(prefix);
        if (assign) {
          const name = esc(assign[1]);
          const handled = new RegExp(
            `\\b${name}\\s*\\.\\s*(?:Dispose|DisposeAsync|Close)\\s*\\(|\\busing\\s*\\(\\s*${name}\\b|\\busing\\s+var\\s+${name}\\b`,
          );
          if (handled.test(ctx.masked)) continue;
        }
        const at = hitAt(ctx, m.index);
        out.push({ ...at, snippet: `new ${m[1]} 不在 using 里，也没 Dispose :: ${at.snippet}` });
      }
      return out;
    },
  },
  {
    id: 'csharp-pinvoke-marshaling',
    listNo: 'CS-11',
    lang: 'csharp',
    tier: 'manual',
    severity: 'error',
    title: 'P/Invoke 的封送假设：托管布局不等于原生布局，字段顺序/大小/字符集都可能对不上',
    fix: '声明式锁死布局：`[StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]` 并给数组字段加 `[MarshalAs(UnmanagedType.ByValTStr, SizeConst = N)]`，与 native 头文件逐字段核对；能不用 P/Invoke 就不用。',
    ref: 'reference/csharp.md#c11',
  },
  {
    id: 'csharp-culture-dependent-parse',
    listNo: 'CS-12',
    lang: 'csharp',
    tier: 'heuristic',
    severity: 'warning',
    title: 'Parse 默认用当前文化：小数点和日期格式随机器变，"1.5" 在德语区解析失败',
    fix: '显式指定：`double.Parse(s, CultureInfo.InvariantCulture)`、`DateTime.Parse(s, CultureInfo.InvariantCulture, DateTimeStyles.None)`；输出同理用 `ToString(CultureInfo.InvariantCulture)`。',
    ref: 'reference/csharp.md#c12',
    detect(ctx) {
      const out = [];
      const re =
        /\b(double|float|decimal|int|long|short|byte|uint|ulong|DateTime|DateTimeOffset|TimeSpan)\s*\.\s*(?:Parse|TryParse)\s*\(/g;
      let m;
      while ((m = re.exec(ctx.masked)) !== null) {
        const open = m.index + m[0].length - 1;
        const list = argList(ctx.masked, open);
        if (!list) continue;
        if (/CultureInfo|InvariantCulture/.test(list.raw)) continue;
        const at = hitAt(ctx, m.index);
        const method = /TryParse/.test(m[0]) ? 'TryParse' : 'Parse';
        out.push({ ...at, snippet: `${m[1]}.${method} 没指定 CultureInfo :: ${at.snippet}` });
      }
      return out;
    },
  },
];
