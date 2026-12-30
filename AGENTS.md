<!-- 由 .githooks/pre-commit 从 CLAUDE.md 自动生成，请勿直接编辑 -->

# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 仓库定位

产出 Android 四架构的 `libquickjs_bridge.so`（Dart FFI）与 `libquickjs-android-wrapper.so`（Android JNI 包装库），供 DsPlayer 的「QJS 引擎插件」跨包 dlopen，执行 TVBox/drpy2/drpy3 生态的 `.js` 爬虫源。引擎基于 **QuickJS-Turbo**（`quickjs-ng 0.18` 基线 + turbo 优化层，MIT）改造：Android/嵌入式适配 + C 扩展模块 + 双业务层（Dart FFI 桥 + Android JNI 包装）。

**业务层不再是唯一 bridge**：本仓自维护代码分为三套引擎深度绑定层，改动/优化需同时考虑：

1. **Dart FFI 业务层**：`bridge/quickjs_bridge.c`（对外 C ABI + DsPlayer 补丁）与 `lib/`（Dart FFI 绑定 + 值编组 + 异步桥）。
2. **Android JNI 业务层**：`native/cpp/`（`quickjs_wrapper.cpp` / `quickjs_context_jni.cpp` / `quickjs_interrupt.cpp` / `quickjs_handle.h`）与 `wrapper-android/`（Java 包装库 + Gradle/CMake 工程）。
3. **C 扩展模块层**：`native/quickjs/ext/`（`modules/*.c` 能力实现、`quickjs_ext.cpp` 注册、`include/qjs_turbo_compat.h` 引擎兼容层、`modules/qjs_compat.c` 兼容实现）。

`native/quickjs/` 根目录与 `native/quickjs/vm/` 是 vendored 的 QuickJS-Turbo 源码（quickjs-ng 0.18 基线 + turbo 优化层），`ext/` 下 boringssl/lexbor/sqlite3/zlib/wasm3 为第三方源码——改它们等于改上游，需格外谨慎并在 commit message 说明原因。

## 常用命令

### 构建（优先 CI）

> 引擎核心已切换为 QuickJS-Turbo（`native/quickjs/vm/`），构建机需 **Python ≥ 3.9**（turbo 原生后端代码生成脚本；`QJS_FRAME_BACKEND=PORTABLE` 可绕过但会失去原生 ASM 加速）。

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

Android JNI 业务层（`native/cpp/` + `wrapper-android/`）由 `wrapper-android/src/main/CMakeLists.txt` 构建（Gradle externalNativeBuild 或直接 cmake），同样 `add_subdirectory(native/quickjs/ext)` 复用 `qjs_engine`，并直接链接 `qjs`/扩展模块；两条业务线共享同一套引擎与 `qjs_turbo_compat.h` 绑定辅助。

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

引擎静态库 + 多业务层（根 `CMakeLists.txt` 只直接构建 Dart FFI 这条线，JNI 线由 `wrapper-android/src/main/CMakeLists.txt` 独立构建）：

1. **`qjs_engine` 静态库**（`native/quickjs/ext/CMakeLists.txt`）：`add_subdirectory(native/quickjs/vm)` 构建 QuickJS-Turbo 的 `qjs` 静态库 + 全部扩展模块 + wasm3/sqlite3/lexbor/zlib/BoringSSL，自包含、无 JNI 依赖。
2. **`quickjs_bridge` 共享库**（`bridge/quickjs_bridge.c` + `lib/`）：Dart FFI 的稳定 ABI 层。所有 `JSValue`（16 字节 struct）改为堆指针传递、所有回调一律 void 签名——这是本层存在的理由，新增 API 必须维持该模式。
3. **`quickjs-android-wrapper` 共享库**（`native/cpp/` + `wrapper-android/`）：Android Java/JNI 业务层，直接链接 `qjs_engine` 并深度绑定 turbo 引擎。

**扩展注册机制**：turbo 的 `JS_NewContext` 不挂钩扩展，宿主在创建 context 后显式调用 `qjs_ext_install_all()`（`ext/quickjs_ext.cpp`）——`bridge/quickjs_bridge.c` 的 `qjs_new_context`、`native/cpp/quickjs_wrapper.cpp` 构造函数与 `ext/tests/qjs_test_runner.c` 均已对接。该函数一次性注册全部 C 模块（Buffer/zlib/fs/crypto/webcrypto/sqlite/wasm/path/HTML/URL/TextCodec）并注入 JS 封装层（Date polyfill/console/sqlite3.js；wasm.js 由 modules/wasm.c 自带 IIFE 注入，不暴露非标准 `globalThis.wasm`）。**新模块只要加进 `ext/modules/*.c` 并在此函数注册，JS 侧启动即可用**；runtime 级 wasm3 环境按 runtime 映射持有，销毁通过 `JS_AddRuntimeFinalizer → qjs_ext_free`。

**turbo 兼容层**（`ext/include/qjs_turbo_compat.h` + `ext/modules/qjs_compat.c`）：补齐 turbo 与 Bellard 扩展 API 差异——`JS_ParseJSON2`/`JS_PARSE_JSON_EXT`（走 libpdjson5）、5 参数 `js_module_set_import_meta`、`JS_IsTypedArray`、`JS_GetDataViewBuffer`、`JS_DumpObjects`、`JS_BOOL`/`TRUE`/`FALSE`/`has_suffix`。业务代码已按 turbo 签名调整（`JS_IsArray`/`JS_IsError`/`JS_IsPromise`/`JS_IsBigInt` 单参、`JS_IsSameValue`、`JS_NewArrayBuffer` 7 参、中断回调 `JSContext*`）。turbo 的 `JS_GetImportMeta` 不自动补 url/main，模块 loader/求值路径需显式调用 `js_module_set_import_meta`。扩展模块静态类 ID 偏移量 `QJS_CORE_CLASS_ID_OFFSET=128`（turbo 内置类到 66）。

**引擎深度绑定（性能关键，两套业务层 + ext 模块共用）**：

- **QBC v2 lazy bytecode**：Dart bridge `qjs_compile` 与 JNI `compile()` 均调用 `QJS_WriteLazyBytecode` 产出 `QBC\0` v2；读取侧 `JS_ReadObject(..., JS_READ_OBJ_BYTECODE)` 透明兼容 legacy `.qbc` 与 QBC v2（函数按需物化，冷启动/常驻堆更优，且不破坏外部 legacy 字节码兼容）。
- **Date 直读**：bridge `qjs_get_date_ms` 用 `JS_IsDate` + `QJS_GetDateValue` 直读内部 `[[DateValue]]` 槽，避免每次 Dart 对象转换都做 `getTime` 属性查找/JS_Call。
- **数组长度直读**：`qjs_array_length`、JNI `length()`/`arrayAdd()`、ext 模块（buffer/url/sqlite/wasm/json5）统一走 `JS_GetLength` / `qjs_get_length_u32`，替代 `JS_GetPropertyStr("length")`。
- **宿主/Java 回调 CClosure**：bridge `qjs_new_host_function` 与 JNI `JSCallFunction` 用 `JS_NewCClosure` 替代 `JS_NewCFunctionData`，省去 func_data 记录/数组与中间 JS 对象。
- **二进制快路径**：`qjs_utils.c` 的 `qjs_typed_array_data` / `qjs_to_bytes` 对 Uint8Array/Uint8ClampedArray 直接 `JS_GetUint8Array`（零 buffer dup/free），Buffer `byteLength`/`from` 先做 typed-array/array-buffer 判定；bridge `qjs_get_bytes` 先做 O(1) class/type 判定，避免普通对象转换时抛异常再清理。
- **JNI 转换缓存**：`QuickJSWrapper` 缓存 `JSObjectCreator` 全局引用，`toJavaObject`/`getGlobalObject` 不再每次对象转换跨 JNI 调 `getCreator()`；Dart `_objectToDart` 数组长度直接 `qjs_array_length`。
- **Turbo 默认优化**：`QJS_FRAME_BACKEND=AUTO`（Android arm64/x86_64、Linux x86_64 等原生 ASM）+ `QJS_BASELINE_JIT=AUTO`（默认开 TJIT+RJIT）+ `JS_NewRuntime()` 默认 fast value pools（注意非零 `JS_SetMemoryLimit` 会暂停池增长）。新增引擎绑定优化统一落到 `ext/include/qjs_turbo_compat.h` / `ext/modules/qjs_compat.c`，两套业务层直接复用，避免各自散落引擎差异代码。

**DsPlayer 补丁（per-context 回调）**：`host_call`/`module_load`/`normalize` 三个回调表存在 `JSContext` opaque（`QjsCallbacks` 结构），而非文件级全局——根治多引擎共存时跨 isolate SIGABRT。`qjs_set_callbacks` 首参是 ctx，`qjs_clear_callbacks` 供 Dart dispose。

**`native/cpp/`（JNI wrapper）不参与根 CMakeLists 构建**，由 `wrapper-android/src/main/CMakeLists.txt` 引用并链接 `qjs_engine`；`wrapper-android/` 是 Android 包装库工程（Java/JNI 业务层）。

## ABI 契约（最高优先级约束）

- `abi/exports.txt` 是 ABI 唯一事实源（51 个导出符号，从现役生产 so 导出）。CI 每次构建比对：**缺符号 = 失败；多符号 = 告警**（需评估同步 Dart 绑定）。
- 导出函数签名与 DsPlayer 的 Dart FFI 绑定严格对应。**改签名 = 改 ABI**，必须同时升 DsPlayer 本体版本并出包，否则旧本体加载新 so 直接 SIGSEGV（2026-09-20 实机事故）。
- 新增导出函数三步缺一不可：① 函数标 `QJS_API`（全库 `-fvisibility=hidden`，不标不导出）；② 同步 `abi/exports.txt`；③ 通知 DsPlayer 侧升版本。
- DsPlayer 侧闸门：`tools/qjs_native/check_abi_compat.py`。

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
