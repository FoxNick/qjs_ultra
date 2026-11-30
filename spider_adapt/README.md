# Spider 源码「单运行时父子上下文 + 异步接口」适配

本目录按**新上传的 `main.zip`（原始 Java fongmi 源码，`com.fongmi.quickjs.*`，旧 `QuickJSContext` 同步 API）**
重新适配到 qjs_final 的 `QuickJSIsolate` 单运行时父子上下文纯异步框架。与上一版（Kotlin 适配）不同，
这一版直接以上传的 Java 源码为基线，保持其类名 / 方法名 / 模块语义。

## 用户四点要求 → 落地映射

| # | 要求 | 实现 |
|---|---|---|
| 1 | 单线程池启动运行时、注入函数到父上下文 | `engine/QuickJsEngine`：一个 `QuickJSIsolate`（一个 JSRuntime + 父 context）在单线程池上创建；`SharedBindingInstaller` 把 `Global`/`Local` 的 `@Function` 作为**共享函数**注入父 context，`installSharedFunction` 自动重放到所有现存/未来的子 context；`http.js` 作共享模块注入。所有 JS 事务（求值→泵 job→读结果）在单线程池 + 引擎锁内串行化。 |
| 2 | 模块加载器：模块名归一化 + 模块编译字节 map 缓存 | `loader/SpiderModuleLoader`：`moduleNormalizeName` 用上传包同款 `UriUtil.resolve` 做 RFC-3986 归一化；`isBytecodeMode=true`；`getModuleBytecode` 用 `ConcurrentHashMap<String,byte[]>` 缓存编译产物。runtime 级注册一次（`setModuleLoader`），父子 context 共用。 |
| 3 | 子上下文创建各源 Spider、执行接口异步化 | `crawler/Spider`：构造时 `engine.createSourceContext()` 为每源建子 context，源脚本经 `evaluateModule` + bootstrap 挂 `__JS_SPIDER__`；`initAsync`/`homeContentAsync`/`categoryContentAsync`/`detailContentAsync`/`searchContentAsync`/`playerContentAsync`/`actionAsync` 返回 `CompletableFuture`，同时保留 catvod 同步外观。 |
| 4 | 模块编译缓存放子上下文、第一个源慢、不用大动代码 | 缓存是**懒**的：仅当某子 context 首次 `import` 时 fetch→token 重写→`compileModule`→put map；后续源直接命中。不做启动期父 context 拓扑预编译，零额外代码改动。`compileCount`/`cacheHitCount` 计数已由测试验证「首源编译、次源命中」。 |

## 目录结构

```
spider_adapt/
├── src/main/java/com/fongmi/quickjs/
│   ├── Startup.java                 启动入口（持有常驻 QuickJsEngine）
│   ├── engine/
│   │   ├── QuickJsEngine.java       单运行时引擎：单线程池 + 父注入 + 异步事务
│   │   └── SharedBindingInstaller.java  @Function → 共享函数（父注入+自动重放）
│   ├── loader/
│   │   ├── SpiderModuleLoader.java  模块名归一化 + 懒编译 byte[] map 缓存
│   │   └── SpiderBootstrap.java     源模块 → __JS_SPIDER__ 引导
│   ├── method/
│   │   ├── Global.java              上传包 Global 适配：Map/List 直通 + 异步 HTTP
│   │   └── Local.java               上传包 Local 适配
│   ├── crawler/Spider.java          每源子 context + 异步接口 + 同步外观
│   └── utils/                       Module/JsErrorReport/SpiderUtils（发包/供源直调 com.github.catvod.*）
├── assets/js/lib/                   上传包 JS 库（cat.js/drpy3.js/http.js/…）
├── tests/
│   ├── SpiderAdaptSuite.java        21 项断言：四点要求 + 真源 + 铁律
│   ├── SpiderAdaptLeak.java         创建/销毁压力（线程/RSS）
│   ├── TestProviders.java           磁盘 assets 供源 + 假 HTTP
│   ├── sources/{cat,drpy}/          上传包真实源原文
│   └── android-stub/                上传包纯 Java Android/catvod stub
├── lib/libqjsiso.so                 宿主 native 库（非 ASAN）
└── build.sh                         一键编译 + 运行
```

## 构建与运行

```bash
cd spider_adapt
./build.sh                 # 编译 wrapper + 适配源码 + stub + 测试，并运行三个 Suite + 压力
./build.sh asan            # 额外：ASAN/LSan 验证（需本机 libasan）

# 单独跑多源并发搜索 req 异步测试：N 轮×6 源（默认 1 轮）
java -Dspider.adapt="$PWD" -cp "jars/*:build/classes" SpiderConcurrentSuite 60
# 单独跑 http.js 用 req 配置异步请求验证
java -Dspider.adapt="$PWD" -cp "jars/*:build/classes" HttpConfigSuite

# 真实 HTTP 请求性能/异步验证（内嵌 HttpServer + 真实网络栈）
#   jdk 后端（默认）：
java -Dspider.adapt="$PWD" -cp "jars/*:build/classes" RealHttpPerfSuite
#   okhttp3 后端（上传包 Connect.to(...).enqueue() 同款，需 jars/* 含 okhttp/okio/kotlin-stdlib）：
java -Dhttp.backend=okhttp3 -Dspider.adapt="$PWD" -cp "jars/*:build/classes" RealHttpPerfSuite
```

依赖 jar 在 `jars/`（gson/okhttp/jsoup/orgjson 等，纯 Java 测试用）。native 库 `lib/libqjsiso.so`
由 qjs_final 的 `native/cpp/quickjs_isolate_jni.cpp` + `native/quickjs/ext` 引擎构建。

## 验证结果

| 项目 | 结果 |
|---|---|
| 功能套件 `SpiderAdaptSuite` | **21/21 通过**：单运行时父注入、模块归一化、懒缓存首慢次快、每源子 context、异步接口、真 cat(3qys)/drpy(Zero) 源加载、realm 隔离、销毁幂等、互不影响 |
| **多源并发搜索 `SpiderConcurrentSuite`** | **33/33 通过**：真延迟+乱序 HTTP 下 6 源并发 search 无提前返回 null、key/wd/body 零串扰；多 context 同时挂起乱序 resolve 按 `rec->ctx` 正确分发；JS 线程数=1、HTTP 后台池有界 |
| **http.js 配置 `HttpConfigSuite`** | **18/18 通过**：options（method/postType/headers/data/timeout/promise）透传至 Java provider；返回结构 code/status/ok/text/content 齐全；req/reqAsync/httpAsync/http 别名等价；complete 回调经 `.then` 正确执行 |
| **真实 HTTP 性能 `RealHttpPerfSuite`** | **24/24 通过**（JDK `HttpClient` 与上传包同款 **okhttp3** 两后端均测）：逐次 6 源 ≈2720ms（串行下界 2400）、批量并发 ≈750ms（并行下界 700），**加速比 3.6x**；请求到达 server 跨度逐次 ≈2400ms / 批量 ≈1-105ms |
| **本地代理闭环 `ProxyServletSuite`** | **6/6 通过**：`getProxy()` 返回真实 `http://127.0.0.1:<port>?do=js`（非 `:-1`）；真 OkHttp 请求代理 URL → HttpServer `?do=js` servlet → 回调 `Spider.proxyAsync()` → JS `proxy()` 真实拉源站；master→子清单→TS 三级链路，末级返回真实 ts 二进制 617956B、sync `0x47`，servlet 调用数=3 |
| **真实 NanoHTTPD server 闭环 `NanoProxySuite`** | **6/6 通过**：直接跑 server.zip 原版 `Server.get().start()`（NanoHTTPD `/proxy` 路由，零改结构）；`getProxy()` 对齐原版 `http://127.0.0.1:<port>/proxy?do=js`；真 OkHttp → Nano `proxy()` → `VodConfig.proxyLocal`（唯一桥接点，测试注册 Spider）→ `Spider.proxyAsync()` → JS 真实拉源站；master→子清单→TS 三级全绿，末级真实 ts 617956B、sync `0x47`；静态资源路由存活 |
| 并发压力（非 ASAN，60 轮×6 源） | 1449/1449 断言通过，RSS 稳定 ≈67MB，无崩溃 |
| 真源 import 链 | `assets://cat/3qys.js` → `./lib/豆瓣评论.js` → `assets://js/lib/cat.js` + `./fetch.js` 全链命中 |
| 压力（非 ASAN，500 轮） | 线程数稳定 1；RSS 平台期 54→55MB，无线性增长 |
| ASAN（detect_leaks=0） | 套件 21/21、并发套件 33/33、并发压力 20 轮 489/489、压力 150 轮：零 UAF / 双重释放 / 越界 |
| LSan（屏蔽 JVM 自身分配后） | **引擎 native 零泄漏**（wasm env 复用修复已随新引擎编入） |
| 纯 Java 兼容 | wrapper + 适配层 + stub 全量编译 140 class，纯 JVM 跑通 |

### 多源并发 req 异步：发现并修复的缺陷

`SpiderConcurrentSuite` 用真实本地 HttpServer（JS 源 URL 直写 `http://127.0.0.1:<port>`、真 OkHttp 发包、按 key 延迟乱序）复现了一个真实缺陷：
原 `QuickJsEngine.callAsyncInline` 用固定 300 次 `Thread.yield()` 忙等异步结果，`yield()` 几乎不产生
真实让出时间，循环在 HTTP 返回前就耗尽 → 6 个并发源全部返回空串（修复前场景 A **6/6 失败**）。

修复：改为「**真实时间上限 deadline（默认 10s）+ 每轮无 job 时 `Thread.sleep(1)` 泵送**」。
后台 HTTP 线程获得真实时间片完成跨线程 `enqueueResolution`，JS 线程下一轮 pump 即可 flush 到结果。
修复后场景 A 全绿；底层多 context 乱序 resolve 场景 B 始终全绿，证明 native `flushResolutions`
按 `rec->ctx` 分发、无跨源串扰。

> **并发模型说明（正确性 vs 并行度）**：一父多子共享单 runtime，JS 执行必须串行（QuickJS runtime
> 非线程安全），故 `searchContentAsync` 逐次调用时，每个源的「求值→泵→读」在单线程池持引擎锁
> 完整跑完——多个源的**异步等待是串行的**（6 源延迟总和 ≈ 单轮耗时，存在队头阻塞）。
> 若需多个源 HTTP 同时发起、并行等待，应使用批量并发模式（场景 B：`engine.execute` 内一次性
> 启动所有源的 async，再统一泵），HTTP 由后台线程池并发执行。两种模式均保证结果零串扰。

### 真实 HTTP 请求：是不是真异步（性能实测）

`RealHttpPerfSuite` 不再用 mock，而是内嵌**真实 `HttpServer`**（真实 TCP/HTTP 栈、多线程、可控延迟，
记录每个请求到达 server 的**真实时刻**作为硬证据），HTTP 后端可切换：

- **默认 JDK `HttpClient.sendAsync`**；
- **发包后端**：原版 `Connect.to().enqueue()`（真 OkHttp）；测试回环见 `tests/TestBackend.java`，忠实复刻上传包
  `Connect.to(...).enqueue(...)`（okhttp3 异步回调 + `Req` 的 method/postType/headers/data/timeout/
  redirect/buffer 语义）。依赖 `jars/` 里的 `okhttp.jar`/`okio.jar`/`kotlin-stdlib.jar`。

6 源延迟 `[700,250,550,100,450,350]ms`（总和 2400、最大 700），两种后端结论一致：

| 模式 | 总耗时 | 请求到达 server 跨度 | 判定 |
|---|---|---|---|
| A 逐次 `searchContentAsync` | ≈2720ms（≈串行下界 2400） | ≈2400ms（请求**明显错开**） | **端到端串行**（单线程池持引擎锁等待，队头阻塞） |
| B 批量并发（底层 API） | ≈750ms（≈并行下界 700） | ≈1-105ms（请求**几乎同时到达**） | **端到端并行**（HTTP 同时发起 + 统一泵） |

**加速比 ≈3.6x**。结论：**HTTP 传输层是真异步/真并发**（无论 JDK HttpClient 还是上传包同款
okhttp3，`enqueue/sendAsync` + 后台线程池 + `PendingPromise`），但**逐次 `searchContentAsync`
接口端到端是串行的**——瓶颈在「单 runtime 必须串行执行 JS + 持锁等待」，不在 HTTP 客户端。
要拿到多源真并行，须走批量并发模式（场景 B）。结果在两种后端下均零串扰、24/24 通过。

> 说明：ASAN 下 RSS 会因 quarantine 保留已释放内存而持续增长，故压力测试的 RSS 判据仅在非 ASAN
> 构建启用；ASAN 下的泄漏判据以 LSan 为准（已确认零 native 泄漏）。JVM 启动器
> （`libjli.so` 的 `JLI_MemAlloc`、`HotSpot os::malloc/os::strdup`）的分配属 JVM 自身，非引擎，
> 已在 `lsan.supp` 中屏蔽。

## 关键实现说明

- **为什么缓存放 loader 而非启动预编译**：用户第 4 点明确「缓存还是在子上下文、第一个源执行慢点、
  不用大动代码」。bytecode byte[] 是纯数据可跨 context 共享；每个子 context 首次 import 仍各自
  `JS_ReadObject` + 建 `JSModuleDef`、各执行一次模块体（realm 隔离、JSValue 不跨 context），
  省掉的是 N-1 次 parse/compile。因此懒缓存既满足「首源稍慢」，又无需改动业务代码。
- **异步 HTTP**：`Global._http` 返回 `PendingPromise`，后台 `Connect.requestAsync()`（OkHttp enqueue）完成时 resolve；
  JS `await req(...)` 真正挂起，事件循环泵 job 驱动恢复。
- **http.js：用 req 统一配置异步请求**（`assets/js/lib/http.js`）：真异步框架下 `req` 恒为 Promise，
  故删掉旧同步语义（`__kotlinHttpSync`、`options.promise` 开关、`reqAsync` 二次包装），改为：
  ```js
  function req(url, options) {
    var o = options || {};
    var p = _http(url, o);                  // options 由 Connect 归一化为真实 OkHttp 请求
    if (typeof o.complete === 'function') { // fire-and-forget 回调
      var cb = o.complete;
      p.then(function (r) { try { cb(r, null); } catch (e) {} },
             function (e) { try { cb(null, e); } catch (e2) {} });
    }
    return p;                               // 恒返回 Promise，await 取结果
  }
  var reqAsync = req; var httpAsync = req;
  function http(url, options) { return req(url, options); }
  ```
  支持的 options：`method / postType / headers / data|body / timeout / buffer / redirect / promise(兼容) / complete`。
  返回结构含 `code / status / ok / content / text / headers`（空响应路径也补齐，见 `Global.emptyResponse()`）。
  **注意**：`complete` 回调经 `.then` 挂在 Promise 上，源脚本若用空转循环等待会阻塞 job 泵送，
  必须 `await` 该 Promise 或让出事件循环，回调才会执行——验证见 `HttpConfigSuite`。
- **异步等待的正确实现**：`QuickJsEngine.callAsyncInline` 用「deadline（默认 10s）+ 每轮无 job 时
  `Thread.sleep(1)`」泵送，**不可用固定次数 `Thread.yield()` 忙等**——后者在真异步 HTTP 延迟下会
  提前返回 null。该缺陷由 `SpiderConcurrentSuite` 场景 A 复现并已修复。
- **参数归属**：异步 Promise 在「当前调用 context」（`currentContext()` ThreadLocal）创建，
  保证一父多子下 Promise 归属正确、JSValue 不跨 context。
- **铁律**：子 context 幂等销毁、互不影响；单线程池 + 引擎锁串行化异步事务；Java 回调强引用随
  isolate 生命周期统一释放；`close()` 幂等关停 runtime。

---

## 本轮追加：真实源单源接口 + 并发搜索 + 代理数据实测（真实外网）

用户要求用上传包里的真实 cat 源（央视频、央视片库）与 drpy 源（drpy2-[磁]6V新版）实测各接口
（含代理数据）与并发搜索。实测**先于臆测**：先写 `RealSourceProbe` 用真实网络跑原始框架，暴露出
两个真实的兼容性缺口，再按铁律 C（保留原版结构、不随便乱改）做**双轨兼容**修复。

### 实测暴露的两个缺陷（真实网络复现）

| 缺陷 | 现象（实测） | 根因 |
|---|---|---|
| ① 同步 `req` 语义缺失 | 央视频 `homeVod/category/search` 全部 `SyntaxError: unexpected token 'undefined'` / `TypeError: cannot read property 'match' of undefined` | 原版 `req` 是**同步**的（`Connect.execute()` 阻塞返回响应对象），上传包真实 cat 源用 `res.content`；当前适配版把 `req` 改成恒返回 Promise，`.content` 为 undefined |
| ② drpy `var rule` 源未接引擎 | 6V 源 `__JS_SPIDER__` 是空对象，`home=undefined`，无接口 | drpy 源是普通脚本 `var rule={...}`，真正的接口由 drpy2 引擎 `init(rule)` 后提供；当前 `SpiderBootstrap` 只按 ES module `import * as spider` 加载，拿不到规则 |

### 双轨兼容修复（最小面、保留原版结构）

- **`Connect.request()`**（同步路径）：`OkHttp.newCall().execute()`，真实源 `res.content` 写法兼容。
- **`Global._http` 双语义**：`options.promise===true`（或 complete 回调）→ `PendingPromise`（原异步路径不变）；
  其余（默认）→ **同步**返回响应 Map（原版 `req` 语义）。
- **`http.js` / `http_compat.js` 双轨**：默认 `http.js` 的 `req` 显式传 `promise:true`（保持既有纯异步框架与
  全部既有测试全绿）；`http_compat.js` 的 `req` 走同步、`reqAsync` 走 Promise——真实源实测用 compat 版。
  `await` 一个非 Promise 值在 JS 中直接透传，故 `await req(...)` 的央视片库照常工作。
- **drpy 源接入引擎**：`Spider` 检测 `var rule` 普通脚本 → `SpiderBootstrap.drpySource()` 生成引导
  （import drpy2 引擎 → 内联 eval rule → `eng.init(rule)` → 挂 `__JS_SPIDER__`）；`init()` 幂等跳过二次
  加载（二次 `eval` rule 里的 `$js.toString` 闭包会触发 native JSValue 生命周期问题——已实测并规避，铁律：杜绝崩溃）。
  `SpiderModuleLoader` 为 UMD 的 `jinja.min.js` 补 `export default globalThis.jinja`（drpy2 引擎依赖）。
- **`Spider.proxyAsync`**：对齐原版 `proxyLocal`，返回 JSON 数组字符串，覆盖代理数据契约。

### 实测结果（`RealSourceSuite`，真实外网优先）

| 源 | 接口实测 |
|---|---|
| 央视频（cat/同步） | home/homeVod/category/search/detail **全部拿到真实 CCTV 数据**（结构合法，耗时 6–433ms） |
| 央视片库（cat/await） | home/category/search/detail + **proxy 代理数据**全部真实可用；proxy 返回 `[404/200,"video/MP2T",...]` |
| drpy2-[磁]6V新版（var rule/引擎） | 引擎加载成功、home/category/search 返回合法结构；源站 `www.66s6.net` 当前 502，空数据为**源站不可达**（非框架缺陷，已标注） |
| 并发搜索 | 3 源并发 search，3/3 合法结构、零串扰，JS 线程数=1 |
| 代理数据（录制样本） | m3u8 重写为 `TS@` 代理 URL ✅；ts 走 `buffer:1` 拿字节→解密→base64，返回 `[200,"video/MP2T",[71,64,...],...]` ✅ |

- 结果：**23/23 通过**。
- 关键教训（铁律）：drpy rule 里的 `$js.toString(()=>{...})` 闭包**禁止二次 eval**——bootstrap 首次 `init` 后
  对外 `init()` 必须幂等跳过，否则 native 层 `JSValue` 生命周期错乱会 SIGSEGV（已实测复现并修复）。

---

## 本轮追加：JS 代码错误异常链路（报告位置而非崩溃）

用户要求：**JS 代码错误必须报告源码位置，而不是崩溃引擎或 App；在业务层修复，测试分析异常处理链路**。
先用 `JsErrorProbe` / `JsCrashProbe` 实测四层链路，暴露两个真实缺陷，再修复。

### 实测诊断（四层链路）

| 层 | 错误形态 | 修复前表现 |
|---|---|---|
| A 同步求值 `isolate.evaluate` | 语法错/TypeError/throw | ✅ `QuickJSException(jsErr)` + `file:line:col` |
| B/C 异步事务 `callAsyncInline` | throw/await rejected | ❌ native `takeUnhandledRejection` 用 `JS_ToCString(reason)` 只拿到 `Error: msg`，**丢失 stack 位置** |
| D Spider 接口 | 业务函数抛错 | ⚠️ 包成 `ExecutionException`，jsErr 标记丢失 |
| **无限递归** | 栈溢出 | ❌ **SIGSEGV（exit=139）**，Java try-catch 完全抓不到——崩溃引擎/App |

### 根因与修复

1. **崩溃根因**：`JS_NewRuntime()` 后未设置栈上限 → 无限递归直接 C 栈溢出。
   修复：业务层 `QuickJsEngine` 构造即 `isolate.setMaxStackSize(512KB)`（`nativeSetMaxStackSize`，不改 native 源码），
   递归变为可捕获的 `InternalError: stack overflow`。实测 SIGSEGV → 可捕获异常 ✅。
2. **位置丢失根因**：native `takeUnhandledRejection` 对 Error 对象只用 `JS_ToCString(reason)`，丢 stack。
   修复（异常链路完整性）：`takeUnhandledRejection` 对 `JS_IsError` 的 reason 提取 `name/message/stack`；
   `throwJSException` 拼 `name: message\nstack` 使 Java 侧可解析。非 Error（throw 字符串）安全回退。
   **关键权衡**：业务层曾尝试用 JS try/catch 保留 stack，但实测栈耗尽时 catch 调用帧无法建立，
   会静默吞掉栈溢出异常——故改为 native 根因修复，业务层只做记录与上抛（铁律 C：不改错误语义）。
3. **业务层可观测**：新增 `JsErrorReport`（结构化 name/message/file/line/column/jsError），
   统一解包 `ExecutionException`/`CompletionException` 链；`QuickJsEngine.lastError()` 与
   `Spider.loadError()/lastError()` 暴露最近错误；`Spider.join()` 原样透传 `QuickJSException`（保留 isJSError+stack）。
   超长递归 stack 截断为 24 行 + 省略提示，防日志/内存爆炸。

### 实测结果（`JsErrorSuite`，34/34 通过）

- 同步层 A1-A3、异步层 B1-B4：全部 `QuickJSException(jsErr=true)` 且带 `file.js:line:col`。
- 结构化报告 C1-C10：`name=TypeError`、`file=c1_report.js`、`line/col` 有效、`format()` 含位置、解包链正确。
- 崩溃防护 D1-D6：无限递归不再 SIGSEGV，而是带位置的 `stack overflow`；记录 lastError；**崩溃后引擎仍可用**。
- 非 JS 异常 E1-E3：普通 Java 异常不误判为 JS 错误；中断异常正确识别。
- **铁律验证**：ASAN/LSan 下 JsErrorSuite 零错误、零泄漏。
