# qjs_ultra 引擎补丁移植 + VM 加速层 + 父子上下文异步改造（交付总览）

本目录是基于 `hjdhnx/qjs_ultra`（QuickJS `2026-06-04`）的完整工作副本，
按需求完成了五～七步的全部改造。**所有改动均通过编译与功能验证。**

## 代码清理说明（本轮）：只保留一套 sp

按「保留一套 sp、多余代码清理」的要求，本轮做了收敛清理：

- **唯一 sp 实现**：`wrapper-android/src/main/java/com/whl/quickjs/spider/`（19 个类，
  即 B 套 fongmi 原版结构替换 A 套额外抽象后的成果）——这是项目里唯一保留的 spider 实现。
- **唯一权威测试**：`spider_adapt/tests/`（18 个测试源文件，`build.sh` 统一纳管）。
- **已删除的历史测试目录**（均引用了已废弃的旧 A 套 `SpiderEngine/SpiderRuntime/SpiderConfig/
  SpiderBindings/SpiderModuleRegistry/...` 类，无法编译、不纳入 `build.sh`，属死代码）：
  `tests/arch_bench/`、`tests/feature_restore/`、`tests/interop/`、`tests/isolate_full/`、
  `tests/spider_async/`、`tests/spider_layer/`、`tests/spider_module/`。
- **已删除**：空的 `spider_adapt/src/main/java/`（B 替换 A 后遗留）、4 个无引用的 `*.bak` 备份文件。

> 下方第一～十四章是按时间顺序记录的能力演进史，其中「测试资产见 `tests/xxx/`」等字样
> 指向的正是上述已清理的历史目录，**仅作演进留档**；当前有效测试与实现以本节两套路径为准。

## 原版 sp 结构恢复说明（本轮）：对齐上传包类名/职责/注入函数

按「参考原版修正 sp 结构」要求，把适配过程中偏离上传包（`com.fongmi.quickjs`）的类名、
职责与注入函数补齐，**内部仍保留纯异步 / 数据直通**，且发包/供源按上传包原版直调 `com.github.catvod.*`（不回退同步框架、不引入任何 Provider 抽象）：

| 原版类/函数 | 本轮修正 |
|---|---|
| `utils/Module.java`（单例 `get().fetch()` + LruCache 300） | **原版**：单例 + `android.util.LruCache(300)`，`fetch()` 按前缀直调 `OkHttp.string/Asset.read/Prefers.getBoolean`；`SpiderModuleLoader` 走 `Module.get().fetch()`，对齐原版 `Spider.createCtx()`。纯 Java 端只有 stub `Asset.read` 把 `assets://` 映射到磁盘（唯一模拟点）。 |
| `utils/Connect.java`（`to/success/error/getPostBody/...`） | **原版**：`to()` 直走 `OkHttp.client(redirect,timeout).newCall().execute/enqueue`；请求参数归一化（getMethod/getPostType/getCharset/isRedirect...）+ 响应转换（success/error，buffer 0/1/2）沿用原版；`Global._http` 走 `Connect.request/requestAsync`。二进制 POST（`binaryBody`）为 app 对接新增。**标准 HTTP 方法自动识别**：`normalizeMethod()` 大小写归一 + 别名（`header`→`HEAD`、`del`/`remove`→`DELETE`），`getRequest()` 按真实方法发包（PUT/DELETE/PATCH/OPTIONS/自定义方法不再降级为 GET；GET/HEAD 无 body），未指定 method 仍是 GET。`HttpMethodSuite` 29 项验证。 |
| `Global.setTimeout(JSFunction, delay)` | **补齐**：注入函数形参声明 JSFunction → native 以句柄传入；回调内 `JSRef.dup()` 复制独立句柄逃逸到 Timer，到时经引擎单线程池+锁调用并 close（零泄露）。 |
| `Global.batchFetch` / `gbkDecode` / `pd` | **补齐**：batchFetch 走 `Connect.request` POST 到 `Proxy.getPort()` 的 `/bf`（原版同款）；gbkDecode 按 GB2312 解码 byte 数组；pd = `parser.pdfh(html,rule,urlKey)`（原版 createCtx 单独 set）。保留 `installSharedFunction` 共享注入（一父多子必需）。 |
| `JSRef.dup()` / native `dupRef` | 新增：复制独立 JSValue 句柄（独立引用计数），支撑跨回调/跨线程长期持有；native `retainRef` 基础设施实现。 |

**顺带修复潜在老 bug**：注入 Java 回调返回 `null`/`void` 时，native `invokeCallback` 与
"抛异常"共用 `result==nullptr` 信号，导致 JS 侧报 `[unsupported type]`（所有 void 注入函数受影响）。
现给 `invokeCallback` 增加 `threw` 出参区分二者：Java 正常返回 null → JS `null`，抛异常 → JS Error。

**清理自造抽象**：`HttpProvider`/`SourceProvider`/`CatVodHttpProvider`/`CatVodSourceProvider` 四个自造类已全部删除，发包/供源回归原版直调 catvod 类；`Startup` 仅 `new Startup()` / `new Startup(Object[])`。`Evaluate/getProperty` 等底层 API 不变；`SpiderRestoreSuite` 10 项验证结构恢复（纳入 `build.sh`）。

## binding 宿主层说明（本轮）：注入与 req 依赖类移出 sp

按「注入不要在 sp 里、req 依赖类也一样、好对接 app」要求，把**注入体系**与 **req 依赖类**
从爬虫业务包 `com.whl.quickjs.spider` 迁到新的**宿主层** `com.whl.quickjs.binding`
（与 spider/wrapper 平级），逻辑代码零改动、仅改 package/import：

| 迁入 `com.whl.quickjs.binding` | 职责 |
|---|---|
| `SharedBindingInstaller` | 注入机制：`@Function` 方法装到父 context，自动重放子 context（仍走共享注入） |
| `Global` / `Local` | 原版宿主函数（md5X/pdfh/_http/setTimeout... + 本地缓存 get/set/delete） |
| `Connect` | req 依赖：请求参数归一化 + 响应转换 + 原版 OkHttp 发包（无 Provider 抽象） |
| `Req` / `Res` / `Cache` / `Info` | req bean 与解析中间 bean |
| `Crypto` / `Parser` / `RSAEncrypt` | 宿主函数依赖的加密/解析工具 |

**保留在 spider**（爬虫调度，非宿主对接）：`Startup`、`QuickJsEngine`、`Spider`、
`loader.*`、`Module`/`JsErrorReport`/`SpiderUtils`。

**app 对接方式**：
- `new Startup()` —— 默认装 binding 层 Global/Local（逻辑对齐原版同步框架）；
- `new Startup(Object[] hostObjects)` —— 追加/覆盖 app 自己的 `@Function` 宿主对象：
  **后安装覆盖同名、新名字追加**，全部走父上下文共享注入、子 context 自动继承。
  宿主对象若声明 `setScheduler(Function<Runnable,Boolean>)` 会自动注入延迟调度器。

**req 增加二进制 POST**（新增能力，请求方式/参数/结果与原版一致）：
- `Connect.binaryBody(options)` 识别 `byte[]`/`List<Integer>` body，`isBinaryPost()` 判定；
  `normalizePostBody` 保留二进制 body 不退化成字符串；
- `Connect.getPostBody()` 按字节构造 `RequestBody`（缺省 `application/octet-stream`）；
- 请求方式 method/postType/form/json/header、参数 buffer/redirect/timeout/headers/data/rejectCoding、
  结果 code/content/headers（buffer 0 字符串 / 1 字节列表 / 2 base64）全部沿用原版语义。
- `BindingHostSuite` 22 项（含真实本地 HttpServer 二进制 POST 回环，服务端按字节无损收到），纳入 `build.sh`。

## 原版结构双端适配说明（本轮）：main.zip 安卓类 + 原版调用链 + 真实后端

按「main.zip 里有安卓类可以用，按原 sp 结构适配支持安卓和纯 Java，不要自造类」要求，
**彻底移除自造抽象**，回归上传包原版结构：

| 关注点 | 做法 |
|---|---|
| 发包/供源 | `Connect.to()` 直调 `OkHttp.client(...).newCall().execute/enqueue`；`Module.fetch()` 直调 `OkHttp.string/Asset.read/Prefers` + `LruCache(300)`——与上传包 `com.fongmi.quickjs` 原版调用链一致 |
| 双端适配 | 安卓端编译 main.zip 的 `com.github.catvod.*` 真类；纯 Java 端编译同名 stub。**业务代码零差异**，仅 classpath 切换实现 |
| 唯一模拟点 | stub `Asset.read()` 把 `assets://xxx` 映射到磁盘 `-Dspider.adapt/assets/...` 与 `tests/sources/...`（纯 JVM 无 AssetManager），并支持内存注册表 |
| 删除的自造类 | `HttpProvider`、`CatVodHttpProvider`、`SourceProvider`、`CatVodSourceProvider`——全部删除，无默认实现、无空值填充 |
| 真实后端测试 | 所有测试走真实 OkHttp 发包到本地 `HttpServer`（`TestBackend`），JS 源 URL 直接写真实 `http://127.0.0.1:<port>`（由 `base()` 注入），**无假域名、无 rewrite 钩子**；含延迟乱序/二进制 POST/参数捕获。HttpServer 正当用途：可控行为端点 + Java 端代理接口（`Proxy.getPort()/bf`）。真实源测试（含代理数据 m3u8/ts）走真实外网，失败如实标注源站不可达、不伪造响应。brotli 走 `jars/brotli-dec.jar` |
| 本地代理接口闭环 | `getProxy()` 对齐原版返回 `http://127.0.0.1:<port>/proxy?do=js`。两套端到端验证（均非直接调 JS）：①`ProxyServletSuite`：`TestBackend` HttpServer `?do=js` 代理 servlet（解析 `url=` payload → 回调 `Spider.proxyAsync()` → JS `proxy()` 真实拉源站 → `[code,ct,body,headers]` 转真实 HTTP 响应，支持文本/字节/base64）；②`NanoProxySuite`：直接跑 **server.zip 原版 NanoHTTPD server**（`Server.get().start()` → Nano `/proxy` → `VodConfig.proxyLocal` 唯一桥接点 → `Spider.proxyAsync()`），零改 server 结构。两者都验证 master→子清单→TS 真实二进制（0x47 sync）全链路 |
| 架构不变 | 一父多子异步、JSRef 句柄、native、模块字节码缓存、共享注入全部保留；仅数据层 Map 直通、同步改异步 |

**app 对接方式**：

```java
// 零配置：main.zip 原生 OkHttp/Asset（真类）+ binding 默认宿主函数 + assets 自动装载 http.js
Startup startup = new Startup();

// 零配置 + app 自定义宿主函数（同名覆盖、新名追加，父上下文共享注入）
Startup startup = new Startup(new Object[]{ new MyHost() });
```

端到端验证：`SpiderRestoreSuite` 10、`BindingHostSuite` 22、`AppSeamlessSuite` 8、
`SpiderAdaptSuite` 21、`SpiderConcurrentSuite` 33、`HttpConfigSuite` 16、`JsErrorSuite` 34、
`RealHttpPerfSuite` 24、`RealSourceSuite` 23 全绿，三套压力 PASS，ASAN/LSan 无问题。

## 一、补丁移植（第五步）→ `PATCHES_APPLIED.md`

按「排除第 1-2 项（heap hardening cage / browser hooks），应用其余补丁」的要求，
采用逐项精准移植（两引擎基线差 5 个月且 quickjs.c 被硬化重写，无法整文件替换）。

已移植并验证：
- **Intl / Temporal**（13+16 个源文件）+ 最小 locale 适配 + JS_NewContext 初始化
- **bcgen** 字节码生成器
- **regexp** 16 位捕获组（255→65535）+ 锚定 prefilter 加速（实测 +7%）+ 零长度修复
- **安全修复**：allocator 超大请求拒绝、作用域上限、js_atod 指数钳制、
  13 处数组循环 watchdog、bionic/FreeBSD malloc_usable_size、NetBSD environ/sighandler_t

有意未移植：heap hardening（破坏 JSValue ABI）、browser hooks、被硬化耦合的检查、
以及按「无收益保持原样」跳过的 `capture_var` 签名变更。详见 `PATCHES_APPLIED.md`。

## 二、VM 加速层（第六步）→ `native/accel/VM_ACCEL_ANALYSIS.md`

- 深度分析 quickjs-turbo：核心 register-frame ASM VM / CVM 强绑定 NG 0.17.0 ABI，
  与 qjs_ultra 栈式 VM 不兼容，照搬会违反铁律 1/2/4，故不移植。
- qjs_ultra 已内置 computed-goto（`DIRECT_DISPATCH`）。
- 基于 qjs_ultra 自身布局新写可插拔 property IC，实测慢 25-30%，依铁律 3 默认禁用。
- 保留框架（`qjs_vm_accel.{h,inc}`）供可插拔 A/B 实验；确认有收益的 regexp 加速已随补丁应用。

## 三、父子上下文 + 真异步（第七步）→ `native/cpp/ISOLATE_AND_ASYNC.md`

- C 层新增 `QuickJSIsolate`（一 Runtime + 主/子 Context）与 JNI 桥
  （createSubContext / pumpJobs / evaluateAsync）。
- Java 层新增 `QuickJSIsolate.java`，事件循环单步驱动 `JS_ExecutePendingJob`。
- 保持原有同步 API 完全兼容；真异步逻辑单元测试通过（Promise pending → resolve → pump → result）。

## 四、真异步生产级加固（本轮追加）→ `native/cpp/ISOLATE_AND_ASYNC_HARDENING.md`

按「杜绝内存泄露与异常崩溃」铁律，对真异步模式全面加固：
- **错误捕捉/异常**：结构化提取 message+stack+name，完整 OOM 兜底，中断单独抛
  `QuickJSInterruptedException`（复用同步框架范式）；
- **上下文销毁**：`shared_ptr` 句柄 + `alive/activeCalls` 析构屏障 + 单独销毁子 context + Java `close()` 幂等；
- **超时中断**：runtime 级 interrupt handler，跨线程中断，死循环可终止且 context 可复用；
- **Java 深度交互**：JS↔Java 回调桥 + `PendingPromise` 异步完成，native 仅持 Java 弱引用打破循环引用；
- **P0 泄露修复**：修复 `qjs_ext_install_all()` 在多 context（父子 realm）下重复创建 wasm3 环境
  导致的泄露——一个 runtime 只建一个 env。
- 验证：7 项压力测试全过、200 次创建销毁仅 256KB 碎片、**ASAN 零泄露**、补丁回归全过。

## 五、Java↔JS 深度交互场景（本轮追加）→ `native/cpp/INTEROP_SCENARIOS.md`

针对真异步 isolate 层此前深度交互能力实际缺失的问题，补齐并做真实 JVM+JNI 端到端测试：
- **数据直通**：JS 对象↔`Map`、数组↔`Object[]`、`Uint8Array`↔`byte[]`、递归嵌套、整数精度保留；
- **函数注入**：`registerFunction(ctx, name, cb)` 具名绑定，同名安全覆盖；
- **类注入/注解注入**：`bind(ctx, receiver)` 扫描 `@Function`/`@JSMethod`/`@ContextSetter` 反射绑定，
  支持业务对象经注入句柄反向调用 JS；
- **互调传参**：`callFunction`/`getProperty`/`setProperty` + 回调复合类型双向直传 + 形参适配；
- **修复 3 个致命 BUG**：回调分发对象错误、setProperty 双重释放、TypedArray 构造参数越界（均会导致崩溃）。
- 验证：**真实 JVM+JNI 50 项交互测试全通过**；ASAN 无 UAF/双重释放；
  LSan 泄露 100% 为 JVM/JNI 误报（无 native 真泄露）；300 轮 RSS 稳定；纯 C++ LeakSanitizer 零泄露。
  测试资产见 `tests/interop/`。

## 六、父子上下文全量测试（本轮追加）→ `tests/isolate_full/README.md`

参考上传包（fongmi/catvod spider）业务模型，把「一个源一个子上下文 + 父上下文共享 +
并发搜索各接口 + 子上下文释放」适配到纯 JVM 环境全面验证：
- **父上下文共享**：新增 `getMainContext()` + `installSharedFunction()` / `installSharedModule()`，
  父 realm 注入的公共函数与模块自动重放到所有子 context（含未来创建的）；采用"模板+重放"
  规避 QuickJS JSValue 不可跨 context 的限制，各 context 独立副本、保持 realm 隔离；
- **callFunction 点路径**：支持 `globalThis.__JS_SPIDER__.home()` 形式的对象方法调用（父对象作 this）；
- **泄露修复**：`destroySubContext()` 同步清理 Java 侧回调强引用映射，杜绝子 context 释放泄露；
- 验证：**983 项断言全通过**（一源一子上下文 + 父共享隔离 + 8×40 并发各接口数据正确 + 子上下文释放幂等）；
  ASAN 无内存错误；400 轮 RC 压力 RSS 平台期稳定；LSan 引擎/C++ 泄露为 0。
  测试资产见 `tests/isolate_full/`。

## 七、一父多子 + 纯异步接口 测试 cat/drpy 源（本轮追加）→ `tests/spider_async/README.md`

把 spider 框架改用**一父多子上下文模式 + 纯异步接口**测试 cat / drpy 源，并修复纯异步
链路上的致命缺陷：
- **真 Promise 修复（致命）**：原异步回调把结果编码成 `"qjs:async:<h>"` 字符串返回 JS，
  `await req()` 根本不等待；现改为 `PendingPromise` 携带句柄，`jsHostCallback` 返回**真 JS Promise**，
  句柄闭环一致；
- **共享异步函数 context 归属**：native 把 `contextHandle` 传给 Java 回调（ThreadLocal），
  新增无参 `createPromise()` 在当前调用 context 创建 Promise（JSValue 不跨 context）；
- **异步结果数据直通**：新增 `resolveObject(Object)`，异步 HTTP 响应（Map/List）直通 JS；
- **引用泄露修复**：resolver/promise/JNI 全局引用全路径配对释放，析构与子 context 销毁清理未投递队列；
- 验证（交付源码 O2 复测一致）：**纯异步探针 2/2、一父多子综合 20/20、真实源原文加载 9/9**；
  cat home/search/detail/play + drpy 一级/搜索 + 90 次并发纯异步调用 + 子 context 释放全过；
  ASAN 无内存错误、400 轮 RSS 稳定、LSan 引擎/C++ 泄露为 0。
  测试资产见 `tests/spider_async/`（含真实 cat/drpy 源原文）。

## 八、sp 层合入引擎 Java 业务层 + 清理同步代码（本轮追加）→ `tests/spider_layer/README.md`

把上传包 sp（spider）业务层完整移植为 Java 并合入引擎业务层，清理全部同步框架，只保留纯异步：
- **sp 层合入**：新增 `com.whl.quickjs.spider` 包（`SpiderEngine`/`SpiderConfig`/`SpiderProviders`/
  `SpiderBindings`/`SpiderRuntime`/`SpiderModule`/`SpiderUtils`），基于 `QuickJSIsolate` 一父多子 +
  纯异步；对外提供 `CompletableFuture` 异步 API 与 catvod 兼容的阻塞外观；
- **异步事务串行化**：`evaluateAsync→泵 job→读结果` 用引擎锁 + 共享单线程池串行化，
  避免并发调用同一 context 串扰，替代每调用 `new Thread`，线程数稳定；
- **清理同步代码**：删除同步 Java 类（`QuickJSContext`/`QuickJSObject`/`QuickJSArray`/
  `QuickJSFunction`/`JSUtils` 等）与 native 同步 JNI（`quickjs_wrapper.cpp`/`quickjs_context_jni.cpp`/
  `quickjs_handle.h`），`CMakeLists.txt` 同步移除；仅保留纯异步框架；
- **纯 Java 兼容**：上传包 `catvod.crawler.Spider` + android stub 在纯 JVM 下全量编译（86 class）
  并与 sp 层端到端跑通；
- 验证（交付源码 O2 复测一致）：**sp 层端到端 12/12、catvod 兼容 5/5**；真实 cat/drpy 源、
  各接口、纯异步变体、并发、realm 隔离、子 context 释放、引擎幂等全过；
  ASAN 无内存错误、300 轮 RSS 平台期无线性泄露、线程数稳定。
  测试资产见 `tests/spider_layer/`（含 README、3 个测试套件、android stub、真实源原文）。

  > **后续收敛（本轮）：B 替换 A**——早期 `com.whl.quickjs.spider` 的
  > `SpiderEngine/SpiderConfig/SpiderRuntime/SpiderBindings/...` 属额外抽象。按用户要求，
  > 已由 fongmi 原版结构且已加固的 `com.fongmi.quickjs`（19 个类：
  > `Startup`/`bean`/`crawler.Spider`/`engine.QuickJsEngine`/`loader`/`method`/`utils`）
  > **整体替换**，包名统一为 `com.whl.quickjs.spider.*`，仍落在
  > `wrapper-android/src/main/java/com/whl/quickjs/spider/`（保留原版子包结构）。
  > 替换后 B 套既有能力全部随迁：deadline 泵送、`JsErrorReport` 结构化错误、drpy bootstrap、
  > `SpiderModuleLoader` 懒编译 byte[] 缓存、`req` 双轨兼容、`setMaxStackSize`、proxyAsync。
  > 权威测试统一为 `spider_adapt/tests/`（204 项 + 压力）；`tests/spider_layer/`、
  > `tests/spider_module/` 降级为历史设计参考（不纳入 `build.sh`）。

## 九、补回同步能力：模块加载 / 运行时操作 / 编译字节码（本轮追加）

对照被清理的同步框架，把此前未移植但确有实用价值的三类能力补回纯异步 isolate 层，
测试资产见 `tests/feature_restore/README.md`。

**1. ES 模块加载（runtime 级，注册一次，全 context 共享）**
- 新增 `ModuleLoader` 接口（签名与同步框架一致：`getModuleStringCode` / `getModuleBytecode` /
  `isBytecodeMode` / `moduleNormalizeName`），`QuickJSIsolate.setModuleLoader(...)` 注入；
- native 在 `JS_NewRuntime` 后调用一次 `JS_SetModuleLoaderFunc2`，回调挂在 runtime 上；
  **不需要、也不应该在每个 context 注册**——父/子 context 共享同一 loader，各 context
  首次 import 时分别触发、各自编译独立的 `JSModuleDef`，行为共享而 realm 隔离；
- 支持源码/字节码两种模式、模块名归一化、JSON 模块（`with {type:'json'}`）、顶层 await 异步模块；
- 新增 `evaluateModule(ctx, script, name)` 以 `JS_EVAL_TYPE_MODULE` 求值触发加载。

**2. 运行时操作（runtime 级）**
- `setMemoryLimit` / `setMaxStackSize` / `runGC` / `getMemoryUsedSize` / `dumpMemoryUsage` /
  `setEnableStackTrace` / `throwJSException`，一次配置全 context 生效。

**3. 编译 / 字节码（context 级）**
- `compile` / `compileModule` / `execute` / `evaluateModule`，字节码可跨 context 执行；
- `compile(JSON)` 的序列化对象字节码供 ModuleLoader bytecode 模式消费（经 `create_json_module`）。

**验证**：FeatureRestoreSuite **30/30**；全量回归 6 套全绿（Interop 50 / IsolateFull 983 /
SpiderAsync 20 / SpiderLayer 12 / RealSource 9 / CatVodCompat 5）；
ASAN 零内存错误、LSan（屏蔽 JVM 误报后）零泄漏；纯 JVM 编译 33 class 兼容。

## 十、sp 层模块加载改造：启动期编译缓存 + 源保留 import（本轮追加）

此前 sp 层用 `SpiderModule.adapt()` 删掉源脚本的 import/export，真实 cat 源首行的
`import { action } from './lib/豆瓣评论.js'` 被抹掉，依赖无法使用。本轮按"启动编译缓存 +
完整 URI import + 一父多子"方案落地，测试资产见 `tests/spider_module/README.md`。

- 新增 `spider/SpiderModuleRegistry.java`：公共模块注册中心。`register(name, source)` 登记 →
  `build()` 按依赖**拓扑序（叶子优先）**用 `compileModule` 预编译成字节码缓存于 Java 层 Map；
  自身实现 `ModuleLoader`（字节码模式），runtime 级注册一次，子 context 的 import 按名命中缓存；
  含 URI 归一化 + basename 回退（容忍 `./lib/x.js` 从不同 base 解析出的前缀差异）。
- `SpiderEngine` 新增 `registerModule()` / `buildModules()` / `modules()`。
- `SpiderRuntime.create()` 检测 ES module：是则 `evaluateModule()` 保留 import + 桥接
  `__jsEvalReturn`，否则保留普通脚本旧路径（drpy var rule 兼容）。
- 引擎层 native 无需改动。

**关键实测结论**：`compileModule` 在编译阶段就回调 loader 解析依赖 → 必须叶子优先编译；
字节码不内联依赖（改 util 源码后重新加载生效）→ 缓存须覆盖整条依赖链；
字节码 `byte[]` 全 context 共享，模块实例/状态各 context 独立（realm 隔离）。

**验证**：SpiderModuleSuite **13/13**；全量回归 8 套全绿（新增本套 + 原 6 套 + FeatureRestore 30）；
ASAN 零错误、LSan（屏蔽 JVM 误报后）零泄漏；纯 JVM 编译 34 class 兼容。

## 十一、按新上传 Java 源码重做单运行时父子上下文异步适配（本轮追加）→ `spider_adapt/README.md`

新上传的 `main.zip` 是**原始 Java fongmi 源码**（`com.fongmi.quickjs.*`，旧 `QuickJSContext` 同步 API），
与此前 Kotlin 适配不同。本轮直接以该 Java 源码为基线，按用户四点要求重做适配，独立于既有
`com.whl.quickjs.spider` 层，落地在 `spider_adapt/`。测试资产见 `spider_adapt/README.md`。

- **要求 1**：`engine/QuickJsEngine` 在单线程池上创建一个常驻 `QuickJSIsolate`（单 runtime + 父 context）；
  `SharedBindingInstaller` 把 `Global`/`Local` 的 `@Function` 作为共享函数注入父 context，自动重放
  到所有子 context；`http.js` 作共享模块注入。异步事务在单线程池 + 引擎锁内串行化。
- **要求 2**：`loader/SpiderModuleLoader` 用上传包同款 `UriUtil.resolve` 做模块名归一化，字节码模式下
  用 `ConcurrentHashMap<String,byte[]>` 缓存编译产物，runtime 级注册一次。
- **要求 3**：`crawler/Spider` 每源建子 context、ES module `evaluateModule` 加载，接口 `CompletableFuture`
  异步化并保留 catvod 同步外观。
- **要求 4**：字节码缓存**懒加载**——仅子 context 首次 import 时编译入缓存，后续源命中；不做启动期
  父 context 拓扑预编译（与第十章的 `SpiderModuleRegistry` 方案不同，本版更简、更少代码改动）。
- `Global` 适配为 Map/List 数据直通 + 异步 HTTP `PendingPromise`；`compileCount/cacheHitCount` 计数
  实测「首源编译、次源命中」。

**验证**：`SpiderAdaptSuite` **21/21**（含真 cat 3qys / drpy Zero 源、import 链、隔离、销毁幂等）；
压力 500 轮线程稳定 1、RSS 平台期 54→55MB；ASAN 零错误；LSan（屏蔽 JVM 自身分配后）引擎 native 零泄漏；
wrapper + 适配层 + 上传 stub 纯 JVM 编译 140 class。一键复现：`cd spider_adapt && ./build.sh [asan]`。

**追加验证：多源并发搜索 req 异步正确性（`tests/SpiderConcurrentSuite.java`）**。用真延迟+乱序 HTTP
复现并修复了一个真实缺陷：原 `callAsyncInline` 用固定 300 次 `Thread.yield()` 忙等，在真异步延迟下
6 个并发源全部提前返回空串；改为 deadline + `Thread.sleep(1)` 泵送后，
- 正确性 **33/33**（6 源并发 key/wd/body 零串扰、多 context 乱序 resolve 按 `rec->ctx` 分发、JS 线程=1）；
- 压力 60 轮×6 源 = 1449/1449 断言通过、RSS 稳定 ≈67MB；
- ASAN 单轮 33/33、压力 20 轮 489/489 零错误；LSan 引擎 native 零泄漏。
并发模型：逐次 `searchContentAsync` 调用因单 runtime 串行而异步等待串行（队头阻塞）；需 HTTP 真并行
时用场景 B 的批量并发模式。详见 `spider_adapt/README.md`。

**追加改造：http.js 用 req 统一配置异步请求（`tests/HttpConfigSuite.java`，18/18 通过）**。真异步框架下
删除旧同步语义（`__kotlinHttpSync`、`options.promise` 开关、`reqAsync` 二次包装），`req` 恒返回 Promise，
options（method/postType/headers/data/timeout/promise/complete）由 Connect 原版归一化为真实 OkHttp 请求，
齐备返回字段 `code/status/ok/text/content/headers`（`Global.emptyResponse()` 空响应路径也补齐），
`req/reqAsync/httpAsync/http` 别名等价，`complete` 回调经 `.then` 正确执行。
> 注意：真源里 `complete` 回调若用空转循环等待会阻塞 job 泵送，须 `await` 该 Promise 或让出事件循环。
ASAN 18/18 零错误、LSan 引擎 native 零泄漏。

**追加验证：真实 HTTP 请求性能 / 是不是真异步（`tests/RealHttpPerfSuite.java`，24/24 通过）**。内嵌真实
`HttpServer`（真实 TCP/HTTP 栈、记录请求到达时刻），发包走原版 OkHttp `Connect.to().enqueue()`（非 Kotlin、非假后端）；纯 Java 测试用 `tests/TestBackend.java`
提供真实本地 HttpServer 回环。实测结论：6 源延迟总和 2400ms / 最大 700ms，逐次 `searchContentAsync` ≈2720ms（请求到达
跨度 ≈2400ms，明显错开）= **端到端串行**；批量并发 ≈750ms（到达跨度 ≈1-105ms，几乎同时）= **端到端并行**，
**加速比 ≈3.6x**。即 HTTP 传输层是真异步/真并发（`enqueue/sendAsync` + 后台线程池 + `PendingPromise`），
瓶颈在单 runtime 必须串行执行 JS + 持锁等待，不在 HTTP 客户端。ASAN 24/24 零错误、LSan 引擎 native 零泄漏。

## 十二、真实源单源接口 + 并发搜索 + 代理数据实测（本轮追加）→ `spider_adapt/tests/RealSourceSuite.java`

用户要求用上传包里的真实 cat 源（央视频、央视片库）与 drpy 源（drpy2-[磁]6V新版）实测各接口（含代理数据）
与并发搜索。**先用真实网络探针实测、再修复**，暴露并修复两个真实兼容性缺口（均违反铁律 C 的原版结构）：

1. **同步 `req` 语义缺失**：原版 `req` 是同步的（`Connect.execute()`），真实 cat 源用 `res.content`；
   适配版恒返回 Promise 导致 `SyntaxError: unexpected token 'undefined'`。
2. **drpy `var rule` 源未接引擎**：drpy 源是普通脚本，接口由 drpy2 引擎 `init(rule)` 后提供；
   适配版只按 ES module 加载，`__JS_SPIDER__` 为空、无接口。

**双轨兼容（最小面，保留原版结构）**：`Global._http` 按 `promise` 开关分流（同步 Map / PendingPromise），
同步路径走 `Connect.request()`（`OkHttp.execute()`）、异步路径走 `Connect.requestAsync()`（`enqueue()`）；
默认 `http.js` 的 `req` 恒 Promise，`http_compat.js` 的 `req` 同步（真实源用），`await` 非 Promise 值透传兼容两种写法；
`Spider` 检测 `var rule` 走 `SpiderBootstrap.drpySource()`（import drpy2 引擎 + eval rule + init + 挂接口），
`init()` 幂等跳过二次 eval（避免 `$js.toString` 闭包触发 native JSValue 生命周期错乱——已实测复现 SIGSEGV
并规避，铁律：杜绝崩溃）；`SpiderModuleLoader` 为 UMD 的 `jinja.min.js` 补 default 导出；新增
`Spider.proxyAsync` 覆盖代理数据契约。

**实测结果（`RealSourceSuite` 23/23 通过，真实外网优先）**：央视频 home/homeVod/category/search/detail
全部拿到真实 CCTV 数据；央视片库全部接口 + proxy 代理数据真实可用；drpy 6V 引擎加载成功、接口返回合法
结构（源站 `www.66s6.net` 当前 502，空数据为源站不可达、已标注，非框架缺陷）；3 源并发搜索零串扰、
JS 线程数=1；代理数据用录制样本验证 m3u8→`TS@` 代理 URL 重写 + ts `buffer:1` 二进制解密/base64。
**ASAN 23/23 零错误、LSan 引擎 native 零泄漏**（铁律：杜绝内存泄露与异常崩溃）。
`build.sh` 已扩展为 7 步（新套件为第 6 步），干净解压后一键全绿。

**新增铁律（`CLAUDE.md` / `AGENTS.md`）**：A 杜绝内存泄露与异常崩溃；B 操作记录清单禁止反馈到客户端列表
（否则 UI 卡死）；C **保留原版功能结构，不随便乱加乱改**——以用户上传的 fongmi Java 原版为骨架，
类名/方法名/字段/接口/调用链尽量原样，改动仅限适配单运行时父子上下文 + 异步接口的最小面；
禁用 Kotlin 重写 Java 源、禁加原版没有的抽象层。

## 十、五方向系统加固（本轮追加）→ `tests/HardeningSuite.java` / `HardeningStress.java`

按用户五方向要求，对 native JNI→Java 业务层→事件循环做了一轮系统加固，全部有自动化测试锚点：

**方向1 JNI 异常捕获（防崩溃）**：
- 新增 `describeJavaThrowable`（类名+message+前 12 帧栈），Java 回调抛出的异常被 native 完整捕获并转成
  带位置的 JS Error，JS 侧 try/catch 可捕获，不再吞异常、不再崩溃、不再跨 JNI 边界传播原始对象；
- 新增 `JNI_TRY_RET/JNI_CATCH_RET/JNI_TRY_VOID/JNI_CATCH_VOID` 宏，为全部 30 个 JNI 入口加 C++ 异常屏障，
  `std::bad_alloc`/`std::exception`/未知异常一律止于 native 层，杜绝穿透 JNI 边界触发 abort；
- **修复真实死锁**：`registerCallbackNamed` 同名重注册时持有 `callbackMutex_` 又调用同样加锁的
  `unregisterCallback`，非递归互斥量自锁导致挂死——改为锁内定位 oldId、锁外解绑（由压力测试暴露并修复）。

**方向2 全数据类型精准直通**：
- 新增标准 UTF-8 ↔ UTF-16 手动编解码（`jsUtf8ToJString`/`jstringToJsUtf8`/`utf8Decode`/`utf8Encode`），
  替换所有 `NewStringUTF`/`GetStringUTFChars`（JNI Modified UTF-8 对 emoji/内嵌 `\0` 会乱码/崩溃）；
  JS→Java 字符串用 `JS_ToCStringLen` 带长度提取，内嵌 `\0` 不再截断；
- Java 层 `adaptArgs` 精准数值适配（long/float 不经 double 中转）、补 char/Character/Boolean 形参；
- 修复 Java 业务层泄露：`registerFunction` 同名重注入时同步清除旧回调 id 的强引用
  （新增 `contextFunctionIds` 精确映射，覆盖/销毁/关闭路径全清理）。

**方向3 深度绑定互调**：`InteropSuite` 50/50（对象/数组/字节/Map 直通、函数/类/注解注入、
`@ContextSetter` 反向调用、双向传参、异步 then/await）；新增 Map 参数双向互调与 char 适配测试。

**方向4 事件循环紧密高效**：新增 `nativePumpUntilIdle`，把整段泵送循环收进单次 JNI 调用，
  消除每轮最多 128 次 JNI 往返与 `boolean[1]` 分配；队列空提前退出、错误统一经 Java 异常回传。

**方向5 综合压测与代码整理**：新增 `HardeningSuite`（27 项）与 `HardeningStress`
  （UTF-8/异常/重注入/异步四路径 300 轮，RSS 平台期增长仅 128KB）；`build.sh` 扩为 9 步并纳入
  ASAN/LSan 覆盖；native 工具层补详细中文注解。
  `build.sh normal` 全绿：21+33+18+24+24+23+34+27 + 压力 500/300 轮；ASAN/LSan 见对应分支。

## 十三、句柄式 JS 对象 API：JSObject / JSArray / JSFunction / JSPromise（本轮追加）→ `wrapper-android/.../wrapper/JSRef.java`

此前引擎 Java 层只有「值转换」模型：`evaluate/getProperty` 每次把 JS 值拷成 Java 值，
无法持有同一个 JS 对象反复读写。本轮补齐**句柄模型**：Java 长期持有一个 JSValue 引用，
对同一对象做 get/set/call。

**native 根基**（`quickjs_isolate.h`）：
- 新增 `JSValueRefRecord` 引用表（`int64` 句柄 → `{ctx, JSValue}`），`JS_DupValue` 持有、
  `JS_FreeValue` 释放且幂等；句柄号单调自增不复用（防 ABA）。
- 全链路锁序统一 **exec → ctx → ref**（recursive_mutex 可重入），杜绝同名重注册类自死锁。
- context 销毁先 `purgeRefsOf`、isolate 析构先 `purgeAllRefs`，再 FreeContext——杜绝悬空/泄漏。
- 句柄复合操作：`refGetProp/refSetProp/refGetElem/refSetElem/refCall/refLength/refToJava/
  refDeleteProp/refPromiseState/refPromiseResult/refEval/refFromValue/refNewObject/refNewArray`；
  `refCall` 支持显式 this 句柄（`obj.method` 语义）。全部走 JNI 异常屏障 + 精准 UTF-8。

**Java API**（`com.whl.quickjs.wrapper`）：
| 类 | 用途 |
|---|---|
| `JSRef` | 基类：typeOf/toJava/get/set/delete/getElement/setElement/length/call/close；4 个 `asXxx()` 类型断言 |
| `JSObject` | getObject/getArray 链式、invoke（以对象为 this 调方法） |
| `JSArray` | 下标 get/set + length |
| `JSFunction` | 重复 call |
| `JSPromise` | state/isPending/isFulfilled/isRejected/awaitSettled/result |

工厂：`QuickJSIsolate.evaluateRef(...)`（按 JS 值类型自动分派子类）、`valueRef(...)`（Java Map/List 构造）、
`newObjectRef/newArrayRef`。

**铁律**：句柄必须 `close()`（推荐 try-with-resources），close 后操作抛 `QuickJSException` 不崩溃；
JSValue 禁跨 context；isolate close 兜底清空全部残留句柄。

**验证**：`JSHandleSuite` 53 项全绿、`JSHandleStress` 200 轮 RSS 增长 1.5MB（平台期）；
`build.sh` 扩为 10 步并纳入 ASAN/LSan；`build.sh normal` 全绿（21+33+18+24+24+23+34+27+53）。

## 十四、注入 / 调用 / 传参全面句柄化（本轮追加）→ `tests/JSInjectRefSuite.java`

在第十三章"Java 主动持有 JS 句柄"基础上，把**其余三个交互方向**也切到句柄模型：

**1. 注入函数支持 JSRef 形参（深度绑定）**
- 声明式掩码：只有 Java 回调形参声明为 `JSRef` 子类（`JSObject/JSArray/JSFunction/JSPromise`）
  才启用句柄传参；其余形参保持值直通，零开销、现有签名不变（向后兼容）。
- native：`JsCallbackBinding.refMask` 存掩码，`invokeCallback` 对 true 位置的复杂 JSValue
  `retainRef` 成句柄，以 `long[]` 传给 Java；新增 `nativeRegisterFunctionMasked`。
- Java：`dispatchCallback(int,long,Object[],long[])` 把句柄 `wrapRef` 成 JSRef 子类替换进实参，
  finally 统一 close；`SharedBindingInstaller` 反射扫描形参生成掩码，`adaptArgs` 对 JSRef
  形参直接传句柄、对非 JSRef 形参（兼容旧签名）用 `toJava()` 导出。
- 铁律：句柄由 native 调用后兜底 release + Java finally close 双保险；回调抛异常也释放，零泄露。

**2. Spider 调用侧改句柄式（业务层旧链路移除，底层保留）**
- `QuickJsEngine.callAsyncRef/callAsyncRefInline`：`evaluateRef(__JS_SPIDER__)` → `JSObject.invoke`
  （真实 this）→ `JSPromise.awaitSettled` 泵 job → `result().toJava()`；全程 try-with-resources。
- `Spider.call` 不再拼 `__spider_ret=await o.xxx(...)`、`joinArgs` 字面量；`RawJs`（drpy init
  原始表达式）改为锁内 `evaluateRef` 求值后作实参直传。
- 删除死代码 `SpiderUtils.joinArgs/argToJs`；保留 `callAsyncInline/joinArgs` 底层 API 供测试断言，
  符合"业务层移除、底层保留"边界。
- rejected Promise 从 reason 的 `stack` 字段重建带源码位置的 `QuickJSException`，报告而非崩溃。

**验证**：`JSInjectRefSuite` 10 项（JSObject/JSArray/JSFunction/JSPromise 形参、混合形参、
异常路径释放、无掩码兼容、父子 context 重放）全绿；`SpiderAdaptSuite` 21、`SpiderConcurrentSuite`
33、`HttpConfigSuite` 18、`JsErrorSuite` 34、`RealSourceSuite` 23（真实 cat/drpy 源）全绿；
`build.sh` 纳入 JSInjectRefSuite。

## 编译与验证

```sh
# 引擎（宿主）
cmake -S native/quickjs/ext -B build-host -DCMAKE_BUILD_TYPE=Release -DQJS_BUILD_TESTS=ON
cmake --build build-host -j$(nproc)
./build-host/qjs_test_runner <test.js>

# Android wrapper（需 NDK）
cmake -S wrapper-android/src/main -B build -DCMAKE_TOOLCHAIN_FILE=<ndk>/android.toolchain.cmake \
  -DANDROID_ABI=arm64-v8a -DANDROID_PLATFORM=android-24
cmake --build build -j$(nproc)
```

最终验证：引擎全量编译通过，regexp / Intl / Temporal / atod / 数组 watchdog 测试全部通过；
isolate 单元测试通过；C++ JNI 与 Java 层语法检查通过。
