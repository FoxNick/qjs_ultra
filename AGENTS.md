<!-- 由 .githooks/pre-commit 从 CLAUDE.md 自动生成，请勿直接编辑 -->

# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 仓库定位

产出 Android 四架构的 `libquickjs_bridge.so`，供 DsPlayer 的「QJS 引擎插件」跨包 dlopen，执行 TVBox/drpy2 生态的 `.js` 爬虫源。引擎基于 [QuickJS](https://bellard.org/quickjs/) 官方源码（MIT）改造：Android/嵌入式适配 + C 扩展模块 + Dart FFI 桥。

**改动范围纪律**：本仓唯一自维护文件是 `bridge/quickjs_bridge.c`（对外 C API + DsPlayer 补丁）。`native/` 下全部是引擎与第三方 vendored 源码（quickjs 核心、boringssl、lexbor、sqlite3、zlib、wasm3）——改它们等于改上游，需格外谨慎并在 commit message 说明原因。

## 常用命令

### 构建（优先 CI）

Actions → `Build quickjs_bridge` → Run workflow（`.github/workflows/build.yaml`）：输入 `arches`（默认四架构）、`release` + `releaseTag`（可选发布 Release）。四架构并行约 10-15 分钟，产物以 artifact（`so-<abi>`）附加。

本地交叉编译前置：CMake ≥ 3.15、Ninja、**Go ≥ 1.20（BoringSSL 源码编译生成阶段必需，缺了会静默回退系统 OpenSSL，在 Android 交叉编译下走不通）**、NDK r25+：

```sh
export ANDROID_NDK_HOME=/path/to/ndk
cmake -S . -B build/arm64-v8a -G Ninja \
  -DCMAKE_BUILD_TYPE=Release \
  -DCMAKE_TOOLCHAIN_FILE=$ANDROID_NDK_HOME/build/cmake/android.toolchain.cmake \
  -DANDROID_ABI=arm64-v8a -DANDROID_PLATFORM=android-24 \
  -DQJS_USE_BORINGSSL_SOURCE=ON
cmake --build build/arm64-v8a -j$(nproc)
# 产物：build/arm64-v8a/libquickjs_bridge.so
```

`-DQJS_USE_BORINGSSL_SOURCE=ON` 是必需的（仓内无 prebuilt BoringSSL）。

### 引擎测试（宿主可执行，非交叉编译）

`ext/CMakeLists.txt` 可独立构建 `qjs_engine` 静态库 + 测试宿主：

```sh
cmake -S native/quickjs/ext -B build-host -DCMAKE_BUILD_TYPE=Release -DQJS_BUILD_TESTS=ON
cmake --build build-host -j$(nproc)
./build-host/qjs_test_runner native/quickjs/ext/tests/test_all.js   # 全量套件
./build-host/qjs_test_runner path/to/case.js                        # 单个测试 = 传任意 JS 文件
```

测试即 JS 脚本：`test(name, f)` 注册用例，失败时 throw 即非零退出。runner 会泵空微任务队列，async/await（WebCrypto 等）可正常完成。非 Android 平台链接 crypto 模块需系统 OpenSSL（或 Go + 源码 BoringSSL）。

## 架构

两层结构（根 `CMakeLists.txt`）：

1. **`qjs_engine` 静态库**（`native/quickjs/ext/CMakeLists.txt`）：QuickJS 核心 + 全部扩展模块 + wasm3/sqlite3/lexbor/zlib/BoringSSL，自包含、无 JNI 依赖。
2. **`quickjs_bridge` 共享库**（`bridge/quickjs_bridge.c`）：Dart FFI 的稳定 ABI 层。所有 `JSValue`（16 字节 struct）改为堆指针传递、所有回调一律 void 签名——这是本层存在的理由，新增 API 必须维持该模式。

**扩展注册机制**：`quickjs.c` 被补丁过，`JS_NewContext` 末尾自动调 `qjs_ext_install_all()`（`ext/quickjs_ext.cpp`），一次性注册全部 C 模块（Buffer/zlib/fs/crypto/webcrypto/sqlite/wasm/path/HTML/URL/TextCodec）并注入 JS 封装层（Date polyfill/console/wasm.js/sqlite3.js）。所以：**新模块只要加进 `ext/modules/*.c` 并在此函数注册，JS 侧启动即可用**；runtime 级资源经 `rt->ext_data` 挂靠，销毁走 `JS_FreeRuntime → qjs_ext_free`。

**DsPlayer 补丁（per-context 回调）**：`host_call`/`module_load`/`normalize` 三个回调表存在 `JSContext` opaque（`QjsCallbacks` 结构），而非文件级全局——根治多引擎共存时跨 isolate SIGABRT。`qjs_set_callbacks` 首参是 ctx，`qjs_clear_callbacks` 供 Dart dispose。

**`native/cpp/`（JNI wrapper）不参与本仓构建**，是上游遗留的参考代码，根/ext 两级 CMake 均未引用。

## ABI 契约（最高优先级约束）

- `abi/exports.txt` 是 ABI 唯一事实源（51 个导出符号，从现役生产 so 导出）。CI 每次构建比对：**缺符号 = 失败；多符号 = 告警**（需评估同步 Dart 绑定）。
- 导出函数签名与 DsPlayer 的 Dart FFI 绑定严格对应。**改签名 = 改 ABI**，必须同时升 DsPlayer 本体版本并出包，否则旧本体加载新 so 直接 SIGSEGV（2026-09-20 实机事故）。
- 新增导出函数三步缺一不可：① 函数标 `QJS_API`（全库 `-fvisibility=hidden`，不标不导出）；② 同步 `abi/exports.txt`；③ 通知 DsPlayer 侧升版本。
- DsPlayer 侧闸门：`tools/qjs_native/check_abi_compat.py`。

## 铁律（最高优先级，适用于 spider_adapt 与全部适配层）

- **铁律 A：杜绝内存泄露与异常崩溃**。任何异步/并发/跨线程改动必须过 ASAN/LSan 与非 ASAN 压力测试。
- **铁律 B：操作记录清单禁止反馈到客户端列表**。把操作记录清单回显到客户端列表会导致 UI 卡死，严禁这样做。
- **铁律 C：保留原版功能结构，不随便乱加乱改**。适配 `com.fongmi.quickjs.*` / spider 层时，以用户上传的**原版源码**（fongmi Java 版，非旧 Kotlin 适配版）为骨架：类名、方法名、字段名、接口形态、调用链尽量原样保留；改动只限「必须适配单运行时父子上下文 + 异步接口」的最小面。**禁止**：引入原版没有的抽象层/类、用 Kotlin 重写 Java 源、为图省事改掉原版方法签名或业务语义、随意增删功能。确需新增（如测试 provider、必要桥接）须明确标注为适配层增量并说明理由。

- **铁律 D：字符串跨 JNI 必须走精准 UTF-8 转换**。JS↔Java 字符串一律用 `jsUtf8ToJString` / `jstringToJsUtf8`（标准 UTF-8 ↔ UTF-16 手动编解码），**禁止** `NewStringUTF`/`GetStringUTFChars`（JNI Modified UTF-8 对 emoji/内嵌 `\0` 会乱码或崩溃）；JS→Java 用 `JS_ToCStringLen` 带长度，禁止 `strlen` 截断。真实源含中文/emoji，此条直接关系铁律 A。
- **铁律 E：JNI 入口必须有 C++ 异常屏障**。每个 JNI 函数用 `JNI_TRY_RET`/`JNI_CATCH_RET` 或 `JNI_TRY_VOID`/`JNI_CATCH_VOID` 包裹，C++ 异常（`bad_alloc`/`exception`/未知）禁止穿透 JNI 边界（否则 `std::terminate` 崩溃）。透过来的 Java 异常用 `describeJavaThrowable` 完整转成 JS Error（类名+message+栈帧），不吞异常。互斥量禁止在持锁状态下调用会再次加锁的函数（同名重注册曾因此自死锁，已修）。

- **铁律 F：JSValue 句柄必须显式 close 且遵守锁序**。句柄式 API（JSObject/JSArray/JSFunction/JSPromise）的 Java 对象必须 `close()`（try-with-resources），close 幂等、close 后操作抛 `QuickJSException`；native 用 `JS_DupValue/JS_FreeValue` 配对持有，句柄号单调自增不复用，context 销毁先 `purgeRefsOf`、isolate 析构先 `purgeAllRefs` 再 FreeContext。JSValue 禁止跨 context。native 句柄表与执行/context 锁的固定锁序为 **exec → ctx → ref**，任何路径不得反转（否则自死锁）。新增句柄操作必须过 `JSHandleSuite` + `JSHandleStress` + ASAN/LSan。
- **铁律 G：注入函数句柄形参用声明式掩码，框架兜底释放**。只有 Java 回调形参声明为 `JSRef` 子类才启用句柄传参（`nativeRegisterFunctionMasked` + `refMask`），其余形参值直通、零开销、签名不变。native `invokeCallback` 对 true 位置的复杂 JSValue `retainRef` 成 `long[]` 传入，Java `dispatchCallback(int,long,Object[],long[])` 用 `wrapRef` 包装后交业务，finally close；**native 在回调返回后（含异常路径）必须兜底 release 全部 retain 的句柄**，双保险杜绝泄露。`SharedBindingInstaller` 反射扫描形参生成掩码，`adaptArgs` 对 JSRef 形参直接传句柄、对非 JSRef 形参用 `toJava()` 兼容旧签名。改注入回调分发必须过 `JSInjectRefSuite` + ASAN/LSan。
- **铁律 H：业务层交互走句柄，底层 API 保留**。Spider 业务调用 JS 接口一律走 `QuickJsEngine.callAsyncRefInline`（evaluateRef → JSObject.invoke → JSPromise.awaitSettled → result().toJava，全程 try-with-resources），**禁止**再拼 `__spider_ret=await o.xxx(...)` 字符串轮询或 `joinArgs` 字面量序列化。`RawJs` 原始表达式在锁内 `evaluateRef` 求值后作实参直传。`QuickJSIsolate.evaluate/getProperty/callFunction` 与 `callAsyncInline` 作为 JSRef 基础设施/测试断言入口保留，不得物理删除（删了 JSRef 的 JS_Eval 根基与测试套件全崩）。rejected Promise 从 reason 的 stack 重建带源码位置的异常，报告而非崩溃。
- **铁律 I：只保留一套 sp，死代码及时清理**。项目里 spider 实现**唯一**为 `wrapper-android/src/main/java/com/whl/quickjs/spider/`（B 替换 A 后的原版结构），权威测试**唯一**为 `spider_adapt/tests/`（`build.sh` 纳管）。禁止再保留引用已废弃旧 A 套类（`SpiderEngine/SpiderRuntime/SpiderConfig/SpiderBindings/SpiderModuleRegistry/...`）的历史测试目录或空 `src`、`.bak` 备份——它们无法编译、不被构建引用，属死代码，按本轮已清理（`tests/arch_bench|feature_restore|interop|isolate_full|spider_async|spider_layer|spider_module/` 已删）。新增 sp 相关代码前先确认是否已有同类实现，避免再出现多套并存。历史演进文档保留但须标注「历史资产已删，以唯一实现/测试路径为准」。
- **铁律 J：sp 结构对齐上传包原版，类名/职责/注入函数不得随意改名或更换**。保留 `com.fongmi.quickjs` 原版的类名与调用链：`utils/Connect.java`（req → Connect.to/success/error）、`utils/Module.java`（单例 `get().fetch()` + LRU）、`method/Global` 全部原版注入函数（含 `setTimeout`/`batchFetch`/`gbkDecode`/`pd`）。适配只允许内部替换（okhttp/Android 依赖直调 `com.github.catvod.*` 原版类（双端 classpath 切实现）、同步改异步、JSObject 改 Map），**不得删类、改名或缺函数**。新增注入函数若需跨回调长期持有 JSFunction，必须 `JSRef.dup()` 复制独立句柄（native `dupRef`）+ 交回单线程池+锁调用 + 用后 close，杜绝跨线程悬空与泄露。注入 Java 回调返回 null/void 必须与"抛异常"区分（native `invokeCallback.threw` 出参），否则 JS 侧报 `[unsupported type]`。改此链路必须过 `SpiderRestoreSuite` + ASAN/LSan。（注：这些类本轮已按铁律 K 迁至 `com.whl.quickjs.binding`，类名/职责/逻辑不变）
- **铁律 L：回归上传包原版结构，双端靠 classpath 切换，禁止自造 Provider 抽象/假后端**。HTTP/供源一律直调 main.zip 的 `com.github.catvod.*` 真类：`Connect.to()` 走 `OkHttp.client(redirect,timeout).newCall().execute/enqueue`，`Module.fetch()` 走 `OkHttp.string/Asset.read/Prefers.getBoolean` + LruCache(300)。安卓端编 main.zip 真类、纯 Java 端编同名 stub（唯一模拟是 stub `Asset.read` 把 `assets://` 映射到磁盘 `-Dspider.adapt` 目录），两端业务代码完全一致。**严禁再引入 HttpProvider/SourceProvider/CatVodHttpProvider/CatVodSourceProvider 或任何假后端/默认实现/空值填充**：已删除，`Startup` 仅保留 `new Startup()` / `new Startup(Object[] hostObjects)`。纯 Java 测试全部走真实 OkHttp 发包到本地 HttpServer（`TestBackend`，JS 源 URL 直接写真实 `http://127.0.0.1:<port>` 由 `base()` 注入，**严禁假域名 + rewrite 钩子**），零 mock 后端；真实源测试（含代理数据 m3u8/ts）走真实外网，失败如实标注源站不可达、不伪造响应。HttpServer 仅两项正当用途：可控行为测试端点（乱序/错误注入/参数捕获）+ Java 端代理接口（`Proxy.getPort()/bf`）测试。brotli 走 `jars/brotli-dec.jar`（`org.brotli.dec.BrotliInputStream`）。app 端 `new Startup(hostObjects)` 零配置即用，http.js 从 `Asset.read("js/lib/http.js")` 原版路径装载。改此链路必须过 `SpiderRestoreSuite` + `BindingHostSuite` + `AppSeamlessSuite` + 全量功能 + ASAN/LSan。 **本地代理服务用 server.zip 原版 NanoHTTPD**：`tests/android-stub/com/fongmi/android/tv/server/` 原样放入 Server/Nano/Route/FastifyRoute/NanoWsd/process/*（零改结构），app 层壳类（VodConfig/Setting/Device/event 等）最小 stub；唯一行为桥接点是 `VodConfig.proxyLocal()` → 测试注册的 `Spider.proxyAsync()`，body 全部来自真实 JS proxy 不伪造。`getProxy()` 对齐原版 `Proxy.getUrl(local)+"?do=js"`（含 `/proxy` 路径）。依赖 jar：`nanohttpd.jar`+`nanohttpd-websocket.jar`(NanoWSD)+`eventbus.jar`。`NanoProxySuite` 端到端验证真 OkHttp→Nano `/proxy`→JS proxy→真实 m3u8/ts。改此链路必须过 `ProxyServletSuite`+`NanoProxySuite`。
- **铁律 K：注入与 req 依赖类归属 binding 宿主层，app 可覆盖，req 支持二进制 POST**。注入体系（`SharedBindingInstaller`/`Global`/`Local`）与 req 依赖类（`Connect`/`Req`/`Res`/`Cache`/`Info`/`Crypto`/`Parser`/`RSAEncrypt`）**唯一归属** `com.whl.quickjs.binding`（与 spider/wrapper 平级），禁止再放回 `com.whl.quickjs.spider.*`（那是爬虫调度：Startup/QuickJsEngine/Spider/loader/Module/JsErrorReport）。注入仍走父上下文共享注入（installSharedFunction），不得改回单 context bind。app 对接：`new Startup()` 默认装 binding 层 Global/Local（逻辑对齐原版）；`new Startup(Object[] hostObjects)` 追加/覆盖 app 自定义 `@Function` 宿主对象——**先默认后 app，同名覆盖、新名追加**，宿主对象声明 `setScheduler(Function<Runnable,Boolean>)` 时自动注入调度器。req 二进制 POST：`Connect.binaryBody()` 识别 body 为 `byte[]`/`List<Integer>`（用 `&0xFF` 保字节），`normalizePostBody` 不得 String.valueOf 破坏二进制；Connect 按字节构造 `RequestBody`（缺省 application/octet-stream）。请求方式(method/postType/form/json/header)、参数(buffer/redirect/timeout/headers/data/rejectCoding)、结果(code/content/headers，buffer 0 字符串/1 字节列表/2 base64)必须与上传包原版一致，只新增二进制 POST 一项。改此链路必须过 `BindingHostSuite`（含真实本地 HttpServer 二进制 POST 回环）+ 全量功能 + ASAN/LSan。 **标准 HTTP 方法自动识别**：`Connect.normalizeMethod()` 大小写归一 + 别名（`header`→`HEAD`、`del`/`remove`→`DELETE`），`getRequest()` 不再把 PUT/DELETE/PATCH/OPTIONS/自定义方法降级为 GET——GET/HEAD 无 body（OkHttp 约束），其余走 `Request.Builder.method(name, body)` 按真实方法发包；未指定 method 仍是 GET（原版语义不变）。改此链路必须过 `HttpMethodSuite`（归一化 + 直发 + JS req 全链路）+ 全量 + ASAN/LSan。

## 关键陷阱

- **行尾**：`.gitattributes` 强制全仓 LF。历史教训：CRLF 的 `\r` 混进 `abi/exports.txt` 导致 CI 符号比对整表判不同。编辑导出清单等基线文件后确认无 CRLF。
- **32 位架构**：`JSValue` 字段直写曾导致 armeabi-v7a 构建失败，已改为跨架构宏（commit abf2209）。写 bridge 层操作 JSValue 内存的代码时沿用现有宏，不要直接按 64 位布局写字段。
- **严格别名**：全库 `-fno-strict-aliasing`（`__js_rc` 指针类型转换所需），不要移除。
- **页对齐**：Android 链接带 `-Wl,-z,max-page-size=16384`（Android 15+ 16KB 页要求）。
- **Windows/MinGW 本地构建**：根 CMakeLists 的 WIN32 分支注入 strndup/sized-delete 补丁与静态 libstdc++，改动链接顺序相关逻辑时注意注释中的符号解析顺序说明。

## 约定

- `AGENTS.md`（供其他 AI agent 的协作入口）是 `CLAUDE.md` 的生成镜像：由 pre-commit 钩子（`.githooks/pre-commit`，启用：`git config core.hooksPath .githooks`）在每次提交前自动重生成。**两份都不要手改 `AGENTS.md`，改动一律落到 `CLAUDE.md`**。
- Commit message：约定式前缀 + 中文描述（`feat:` / `fix:` / `fix(ci):` / `chore:` / `docs:`）。
- 引擎能力权威清单：`docs/quickjs-android-api-docs.html`（**重点 §23 全局速查表**）。写 JS 源或改桥接时的原则：**so 已有的 C 能力（md5/base64/GBK/HTML 解析等）不要用 JS 重造**。
- DsPlayer 侧背景文档（另一仓库）：`docs/plugin/QJS-PLUGIN-DESIGN.md`、`docs/plugin/QJS-PROCESS-ISOLATION-DESIGN.md`（per-context 改造完整背景）、`tools/qjs_native/`（本地构建与 ABI 校验脚本）。
