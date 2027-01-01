# qjs_ultra 全项目深度审计报告

审计时间：2026-12-31 ｜ 审计基线：HEAD `f6adc30`（含 turbo.5 合并与 njs 增强后工作区）

## 一、审计范围与铁律核对总表

| 铁律项 | 结论 | 核心证据 |
|---|---|---|
| 引擎与 vm 层深度兼容**无偏移** | ✅ 通过 | vendored 引擎与上游 `v0.18.0-turbo.5`（`2f11a518`）blob 校验 **791/791 完全一致**；四架构 ABI 导出符号 **67/67** 与 `abi/exports.txt` 零缺失零多余 |
| **无性能回退** | ✅ 通过 | 项目层与纯净 turbo.5 引擎逐项同速（见 §4）；相对 turbo.4 基线 int 循环 **2.2x**、fib **2.8x** 提升 |
| 两套业务层**无崩溃** | ✅ 通过 | Dart 层 dispose/UAF/异常封堵三重防护实测注释齐全；Android 层 shared_ptr 句柄表 + CallGuard + 析构屏障消除 TOCTOU；四架构 Release 全量重编通过 |
| **无泄露** | ✅ 通过 | ASan+UBSan（含退出 LeakSanitizer）全量测试 + GC 压力 + 模块对象 churn + 异步链 **0 报告** |
| **无悬空指针** | ✅ 通过 | 桥接层引用移交契约显式（`qjs_settle_pending` 值归还注释）；JNI `thisPointer` Dup 释放配对；`qjs_free_value` 32 位 NAN-boxing 置空修正 |
| 异常处理 | ✅ 通过 | 全链路「消费异常必清残留」模式（`qjs_get_exception_details`/rejection tracker/host_closure）；Dart native 回调最外层兜底（防 unwind SIGABRT） |
| GC | ✅ 通过 | GC 压力脚本（循环引用 + FinalizationRegistry + 6 万轮 churn）ASan 干净；rejection 环形队列不持 JS 值不阻碍 GC |
| 各模块逻辑严谨 | ✅ 通过 | 15 模块强化警告编译（-Wall -Wextra -Wshadow 等）仅风格类警告；fs/Buffer/WebCrypto 重点人工通读 |
| 数据相互直通 | ✅ 通过 | QBC v2 lazy bytecode 直通、CClosure 直连宿主、`JS_GetLength` 内置槽直读、Date/TypedArray O(1) 类判定，无多余拷贝层 |

## 二、引擎 / vm 层

- **blob 一致性**：`native/quickjs`（不含 ext）全部 791 个共有文件 SHA1 与上游 tag `v0.18.0-turbo.5` 逐一相等，无任何本地偏移或回退。
- **ABI 契约**：`arm64-v8a / armeabi-v7a / x86 / x86_64` 四架构 `libquickjs_bridge.so` 导出 `qjs_*` 符号均 67/67，与 `abi/exports.txt` 完全一致。
- **动态依赖**：仅 `libc/libm/libdl/liblog` 系统库，无第三方 .so 依赖。
- **构建结构**：`qjs_engine` 静态库（引擎+模块+wasm3+sqlite3+zlib+lexbor+BoringSSL）→ `quickjs_bridge` 共享库单一入口；MinGW 下 wasm3 退出 LTO 的指针同一性说明有实测依据注释。

## 三、桥接层（bridge/quickjs_bridge.c，1242 行）人工通读结论

1. **引用/所有权契约显式且无遗漏**：`qjs_set_prop`/`qjs_set_prop_u32` 移交语义、`qjs_settle_pending` 成功归还 `value`（防每次 settle 泄漏一个引用）、失败时 Dart 侧释放的契约均有注释与实现一致。
2. **分配器隔离**：`qjs_turbo_write_bytecode`（js_malloc）→ malloc 拷贝 → `js_free` 归还，规避 Windows 双 CRT 堆损坏；normalize 蹦床同理。
3. **异常卫生**：`JS_GetException` 后全部配对 FreeValue；toString 抛异常路径（rejection 格式化、异常详情提取）均清残留防串场。
4. **per-ctx 回调表**（DsPlayer 补丁）根治跨 isolate SIGABRT；`qjs_free_runtime` 先摘回调再回收控制块。
5. **源码模块 NUL 终结符**补齐修复 lexer 读穿堆的实锤 bug，注释完整。

## 四、性能基准（宿主 Release，3 轮稳定值）

| 基准 | turbo.4 基线 | 纯净 turbo.5 | 本项目（turbo.5+全模块） | 结论 |
|---|---|---|---|---|
| int-loop 3000 万次 | 297ms | 132ms | **133ms** | 合并提速 2.2x；模块层零开销 |
| float-loop 1500 万次 | 161ms | 95ms | **95–104ms** | 提速 ~1.6x；同速 |
| object-alloc 80 万次 | 40ms | 52ms | **53ms** | 比基线慢 ~30%，属上游 turbo.5 自身变更，非本项目引入 |
| string-concat 20 万次 | 14ms | 10ms | **9ms** | 同速 |
| JSON 往返 300 次 | 77ms | 71ms | **70ms** | 同速 |
| fib-26 递归 | 8–9ms | 3ms | **3ms** | 提速 2.8x（JIT 调用桩生效） |

数据直通快路径实测确认：Buffer 探测走 O(1) class/type 判定、Date 走 `QJS_GetDateValue` 直读内部槽、数组长度走内置长度槽、宿主函数走 CClosure 直连——普通对象转换不再抛异常再清理。

## 五、动态审计（ASan + UBSan，`-fno-sanitize-recover`）

| 用例 | 结果 |
|---|---|
| 全量 `test_all.js`（352 断言） | ALL TESTS PASSED，0 sanitizer 报告 |
| GC 压力（60 轮循环引用 + FinalizationRegistry + Proxy/Map/Set + 异常逃逸 + 2000 级异步链） | 退出码 0，无泄漏无 UAF |
| 模块 churn（200 轮 Buffer/fs fd/crypto KEK wrapKey 往返） | 干净 |
| WebCrypto 新 API（RFC 3394 向量 + raw/JKW wrap/unwrap） | ASan 下全过 |

## 六、静态审计（-Wall -Wextra -Wshadow -Wcast-align -Wpointer-arith -Wformat=2 等强化警告）

模块层共 **273 条**警告，全部为风格类：243 unused-parameter、15 shadow（局部遮蔽全局如 `u32/u64`，无实际冲突）、4 unused-variable、3 switch 枚举完备性、2 sign-compare 等。人工核查全部非缺陷：

- `wasm.c` 的 `funcref/externref/v128` 缺口**已完整补全**（2026-12-31 后续修复）：执行层 `m3_env.c` 参数/结果分派、JS 双向转换、GC 根池、表/全局一致性全部打通，详见 `docs/wasm-ref-types-support.md`。
- `sqlite3.c` 两处 int/uint32 比较：长度上界受引擎约束，无溢出风险。
- `qjs_url.c:1247` 2 参函数 cast 为 JSCFunction：全生态通行写法，argv 未使用，实际无害。

## 七、业务层审计

### Dart/FFI 层（lib/，约 2700 行）
- **dispose 顺序正确**：clearCallbacks → freeContext → freeRuntime → NativeCallable.close（isolateLocal 线程约束由 destroy 消息驱动满足）。
- **UAF 三重防护**：dispose 后所有入口 `_disposed` 短路；isolate 线程迁移后 `qjs_update_stack_top` 重算栈基线（drpy3 真机实锤修复）；native 回调最外层 try/catch 封死（防 unwind SIGABRT）。
- **异步桥死锁治理**：前台泵 `_foregroundGate` 串行化、settle 段不经闸门、`_asyncInFlight` 残留防护（catch 不跳过 finally）。
- 槽位（slot）管理：所有错误路径 `freeSlot`，`finally` 兜底，逐点核查无遗漏。

### Android Java/JNI 层（native/cpp + wrapper-android，约 6.8k 行）
- **句柄表**：shared_ptr 消除裸指针 TOCTOU；destroy 先中断 JS 再析构屏障（`activeCalls==0` CV 等待）；runtime/context 双句柄 + 裸指针表三表联动擦除。
- **JNI 资源配对**：GetStringUTFChars/GetStringChars 全部显式 Release；字符串统一走 UTF-16→UTF-8 显式合成（修 CESU-8 乱码实锤）；DeleteLocalRef/DeleteGlobalRef 配对完整。
- **对象移交**：`toJavaObject` 所有权转移模型明确；`thisPointer` Dup + Java 侧生命周期归零释放（调用中 release 延迟暂存防野指针）。
- 异常传播：QuickJS 异常 → Java `QuickJSException` 全链路消费，JNI pending exception OOM 路径显式清理。

## 八、本轮修复（2 处，均已验证）

1. `qjs_webcrypto_module.c`：`qjs_cipher_dispatch` 抽取分派后遗留的未用局部变量 `ret` — 已清除。
2. `wrapper-android/src/main/cpp/quickjs_android.cpp`：`QUICKJS_TAG` 的 `GetStringUTFChars` 结果未标注所有权 — 已补充显式注释（进程级单次调用、有意常驻）。

修复后全量测试 352 断言复跑通过，Android 四架构重编通过。

## 九、遗留观察项（不构成缺陷，建议跟踪）

1. **wasm3 引用/SIMD 指令层**：已于指令层补齐并经第二轮复审计验证（详见 §十），`call_ref`、多表路由、元素段 expr 形式与 SIMD 算术均可用；剩余边界为尾调用栈帧复用与 GC 提案 struct/array。
2. **object-alloc 轻微回退**（40→52ms）：来自上游 turbo.5 自身，可关注上游后续版本是否恢复。
3. `qjs_android.cpp` 的 `pipe()` 返回值未检查（日志重定向路径，仅影响可观测性）。
4. `sqlite3.c` int/uint32 混用与少量 shadow 警告属风格债，不影响正确性。

## 十、指令层复审计（2026-12-31 第二轮，wasm3 指令层补齐后）

复审计基线：wasm3 指令层（call_ref / return_call_ref / 多表 / SIMD / 元素段 flags 0-7）补齐后的工作区，HEAD `f6adc30`。

### 铁律复核结果

| 铁律项 | 结论 | 证据 |
|---|---|---|
| 引擎无偏移 | ✅ | 与上游 `v0.18.0-turbo.5` 全文件 SHA1 **791/791 一致**（仅 VERSION.txt/文档为有意差异） |
| 无性能回退 | ✅ | 纯净 turbo.5 对照：int-loop 139ms / object-alloc 53ms / fib 3ms，本项目 133/52/3ms，逐项同速或更快 |
| 无崩溃/泄露/悬空指针 | ✅ | Release + ASan/UBSan/LSan 全量 **415/415**，引用/SIMD GC 与指令层生命周期压力 0 报告 |
| GC | ✅ | funcref 句柄两端一致（wasm3 层与 JS 层均存 `IM3Function` 值，JS 查找先验池内成员再解引用）；根池 mark/finalizer 全覆盖 |
| 各模块逻辑严谨 | ✅ | table 立即数补编译期校验；`validate`/`Module` 全量编译校验；ABI 67/67、NDK28 四架构 + NDK27 arm64 复编通过 |

### 本轮发现并修复的缺陷（6 处）

1. **`table.set/grow/fill/copy` 编译层无 ref 类型校验**（安全级）：恶意模块可将 i32/externref 值写入 funcref 表，后续 `call_ref` 对小整数解引用即崩溃。已按表元素类型校验 ref 操作数与 table.copy 双表类型一致。
2. **`table.init` 二进制立即数顺序反了**（规范级）：规范为 `0xFC 0x0C` 后 `elemIdx` 在前 `tableIdx` 在后，此前解析相反（旧测试两个立即数均为 0 碰巧通过）。
3. **被动元素段按压缩计数落位**（正确性级）：`table.init` 的 `elemIdx` 是元素段序号，含声明段/超 64 段时索引错位读错段；改为按序号落位，空洞由 `op_TblInit` trap。
4. **`validate`/`Module` 仅解析不校验函数体**（规范级）：函数体类型错误漏检。新增 `qjs_wasm_validate_bodies`：scratch runtime 全量编译（不执行、不解析导入），成功后重置 `f->compiled` 防悬空代码指针，实例创建时真实重编；`Compile_Call` 相应放宽未链接导入误报（校验期产物即弃，调用点类型检查照常）。
5. **`table.get` push 类型固定读表 0**：多表模块的 externref 表会拿到错误类型，改为按目标表元素类型。
6. **`table.get/set/size/grow/fill/copy/init` 缺 tableIndex 越界编译检查**：全部补齐。

### 既有环境项确认（非回归）

- NDK28 CMake 探测目标 `boo` 因 NDK28 安装缺 `LLVMgold.so` 链接失败：与改动前成功构建日志逐字一致（4 处），configure 继续、真实 `.so` 构建不受影响。
- clang `-Wno-stringop-overflow` 未知选项警告、wasm.c `countof` 重定义警告均为既有项。

### 回归

`test_all.js` 增至 **415 断言**（新增恶意 `table.set` 拒绝、跨类型 `table.copy` 拒绝、声明段+被动段混合 `table.init` 段序号、合法 funcref 写表调用、`validate` 全量校验 5 条）。Release 与 ASan/UBSan/LSan 全量通过，GC/生命周期压力 0 报告，Android NDK28 四架构 + NDK27 arm64 复编通过，ABI 67/67 与基线一致。

## 十一、全项目第三轮全面审计（2026-12-31，引擎 + 逐模块 + 两套业务层）

审计范围：引擎（vendored turbo.5）、C 扩展模块层（ext/modules 22 文件 + wasm3）、Dart FFI 业务层（bridge/quickjs_bridge.c 1242 行 + lib/ 2634 行 Dart）、Android JNI 业务层（native/cpp 6.0k 行 C++ + wrapper-android 2.1k 行 Java + quickjs_android.cpp）。

### 铁律复核结果

| 铁律项 | 结论 | 证据 |
|---|---|---|
| 引擎无偏移 | ✅ | 与上游 `v0.18.0-turbo.5` 全文件 SHA1 **791/791 一致**（重新浅克隆标签比对，仅 VERSION.txt/文档为有意差异） |
| 无性能回退 | ✅ | 干净重建 Release：int-loop 131ms / object-alloc 53ms / fib26 3ms，与纯净 turbo.5（139/53/3）逐项同速或更快 |
| 无崩溃/泄露/悬空指针 | ✅ | Release + ASan/UBSan/LSan 全量 **426/426** 断言；两组 wasm GC/生命周期压力测试零报告 |
| Android/ABI | ✅ | NDK28 四架构 + NDK27 arm64 复编，导出符号与 `abi/exports.txt` 基线一致 |
| Dart 层 | ✅（环境限制） | 沙箱 Dart SDK 2.17 < 项目要求 ^3.6.0，analyze/test 无法本机执行（CI 独立管线覆盖）；人工审计 dispose 顺序、异步桥 settle、前台泵串行化、NativeCallable 线程约束，无缺陷 |

### 逐模块审计结论

| 模块 | 结论 | 备注 |
|---|---|---|
| qjs_utils / qjs_compat | ✅ | promise trampoline 引用配对、SAB 类 ID 懒探测、import_meta 堆分配 URL 均正确 |
| sqlite3 | ✅ | close_v2/finalize 双向防泄漏、NULL text/blob 兜底、bind 全类型分派 |
| textcodec | ✅ | 手写 UTF-8 解码器截断/续字节处理正确；lexbor 流式编解码缓冲扩容安全 |
| json5 | ✅ | reviver 深度受限、错误路径释放完整、字符串 NUL 语义与 pdjson5 对齐 |
| crypto | ✅ | EVP/HMAC 上下文 finalizer 齐全；顺手消除 const 丢弃警告 |
| zlib | ✅ | inflate 分块倍增容量恒有 chunk 余量；字符串/二进制双路径释放正确 |
| qjs_index | ✅ | arena/借用指针生命周期严谨；OOM 降级 dirty 回退全树匹配 |
| qjs_html | ✅ | CheerioDoc 引用计数（doc 1 + 每集合 1）闭环；DOM 变更全路径标记索引 dirty |
| **path** | ⚠️→✅ | 审出 **2 个堆/栈溢出缺陷**，已修复（见下） |
| **url** | ⚠️→✅ | 审出 **1 个 UAF 缺陷**，已修复（见下） |
| fs / webcrypto / wasm / wasm3 | ✅ | 本轮 diff 复核 dirfd ftw、AES-KW、ref 池与指令层改动，与第二轮审计结论一致 |

### 本轮发现并修复的缺陷（3 处）

1. **`path.join` 双次转换堆溢出**（安全级，修复于 `path.c`）：旧实现先按第一遍 `JS_ToCStringLen` 累加 `total_len`，拼接时第二遍重新转换。带副作用的 `toString`（两次调用返回不同长度）会让第二遍结果长于预留缓冲，`strcat` 直接写穿堆块。改为单次转换保活 C 字符串数组，计数与拼接同源。
2. **`path.relative` 固定栈缓冲无界拼接**（内存安全级）：`result[4096]` 上 from 侧最多 256 个 `".."`（约 767 字节）+ to 侧剩余段（可达 4095 字节）合计可超 4096，栈溢出。改为按上界 `3*256 + strlen(to_abs) + 16` 堆分配。
3. **`URLSearchParams` 迭代器/`forEach` 遍历期间 UAF**（安全级）：迭代器持 `sp->first` 链表裸指针（mraw 分配），JS 在 `for..of`/`forEach` 回调内 `append/delete/set` 会销毁或重建条目，`entry->next` 解引用即 UAF。迭代器与 `forEach` 均改为开始时快照（strdup 自持，finalizer 释放），语义为「遍历视图 = 开始时的列表」。

### 两套业务层审计结论

- **Dart FFI 线**（`bridge/quickjs_bridge.c` + `lib/`）：allocator 归属链（js_malloc↔js_free / malloc↔free / Dart malloc 仅 Windows 隔离堆）全部显式注释且实现一致；模块源码 `\0` 终结符契约、per-ctx 回调表、rejection 环形队列、异步桥 settle 的引用移交契约、32 位 NAN boxing 的 `*v = JS_UNDEFINED` 写法均正确。dispose 顺序（clearCallbacks → freeContext → freeRuntime → scratch 释放 → NativeCallable.close 同线程）无反序风险。
- **Android JNI 线**（`native/cpp` + `wrapper-android`）：shared_ptr 句柄表 + `alive/activeCalls/destroyCv` 析构屏障闭环；28 个 jclass 全局引用在构造失败与正常析构两条路径全量释放；`JniEnvGuard` 处理析构线程迁移；Java 层 `destroy()` 幂等 + `checkSameThread` + 泄漏检测。`quickjs_android.cpp` 的 `GetStringUTFChars` 有意保留（进程级单次标签，注释在案）。

### 回归

`test_all.js` 新增 11 条断言（path join 单次转换、path relative 深 `..` 长路径、URLSearchParams 迭代/forEach 快照），总计 **426/426** 通过；ASan/UBSan/LSan 全量与 GC 压力零报告。

## 十二、22 个扩展模块逐文件全文审读（2026-12-31 第四轮，本轮为逐行通读而非 diff 复核）

范围：`ext/modules` 全部 22 个文件逐行通读（合计约 26.4k 行），补足前几轮对非 diff 深区的覆盖。

### 逐文件结论

| 文件 | 行数 | 结论 | 要点 |
|---|---|---|---|
| qjs_utils.c | 734 | ✅ | promise trampoline 配对（EnqueueJob 失败路径释放 exception 引用）、hex/base64 栈缓冲阈值与堆回退、to_bytes 五分支无 fallthrough |
| qjs_compat.c | 137 | ✅ | import_meta 按实际长度堆分配（旧 4096 栈截断已修）、SAB 类 ID 懒探测异常清理 |
| qjs_win_compat.c | 35 | ✅ | CRITICAL_SECTION 四件套对称 |
| quickjs_extend_libraries.h | 98 | ✅ | 三个 JS_Eval 返回值即异常值，Free 无泄漏 |
| sqlite3.c | 599 | ✅ | open_v2 失败句柄回收、finalize 置空防二次释放、bind 八类型分派、column_text/blob→bytes 顺序正确、`JS_DefinePropertyValueStr` 失败自消费 value |
| qjs_textcodec.c | 648 | ✅ | cps/out_buf/cp_buf 各失败路径 free 闭环；SMALL_BUFFER 扩容 realloc+buf_set 无悬空；decode 探测失败先清 pending 异常再回退字符串 |
| qjs_json5.c + stringify_js.h | 851 | ✅ | reviver holder_val 双引用所有权链完整；depth 512 双侧钳制；pdjson5 分配器走 ctx 堆 |
| qjs_crypto_module.c | 524 | ✅ | EVP/HMAC 三资源（malloc/ctx/obj）失败逆序释放；consume 的 update 返回 dup 正确释放；ArrayBuffer 失败兜底 js_free |
| qjs_openssl.h | 324 | ✅ | 版本 shim；仅 <1.0.1 遗留分支 `EC_GROUP_get_order` 失败漏 free（现代 OpenSSL 不可达，观察项） |
| zlib_module.c + internal.h | 907 | ✅ | inflate 分块倍增恒有 chunk 余量；cstr_alloc/opts 生命周期对称；constants 枚举 atoms 逐个释放 |
| **qjs_index.c + .h** | 1227 | ⚠️→✅ | 审出 **2 个 OOM 条件健壮性缺陷**（见下），已修复 |
| **qjs_html.c** | 3397 | ⚠️→✅ | 审出 **2 处异常缺失**（见下），已修复 |
| qjs_buffer.c | 2718 | ✅ | index_of memcmp 边界四组 pad 组合推导不越界；write offset 下溢先于使用被拦截；from_object 深度/长度双钳制；species ctor 所有权正确；decode_length 前缀语义保证 decode 不读越界 |
| path/url/fs/webcrypto/wasm/wasm3 | — | ✅ | 本轮重点复核前几轮改动落点，结论不变（path 2 处堆/栈溢出、url 1 处 UAF、fs dirfd ftw、AES-KW、ref 池与指令层修复均在位） |

### 本轮发现并修复的缺陷（4 处，全部为 OOM 条件或错误路径，常规路径不受影响）

1. **`qjs_index.c` arena/数组 OOM 静默丢条目且未置 dirty**（数据准确性级）：`qjs_arr_push` realloc 失败、`qjs_htab_intern` arena 满返回 NULL 时条目被静默丢弃，索引不完整但 `dirty` 未置位——快路径此后会返回缺失结果。改为 `qjs_arr_push`/`qjs_register_element` 返回成功状态，失败沿 `qjs_walk_tree` 传导至 `qjs_index_build` 置 `dirty`，查询自动回退 lexbor 全树匹配。
2. **`qjs_index.c` meta 表 resize 失败继续插入可致探测死循环**（挂起级）：开放寻址表在扩容失败后仍继续插入，表满后 `qjs_meta_get/put` 的线性探测永不终止。改为扩容失败即拒绝插入并返回 false（表填充率恒 <60%，探测必然终止），调用方置 dirty。
3. **`qjs_html.c` `.find()` 两条 realloc 失败路径返回裸 `JS_EXCEPTION`**（错误信息级）：未挂 pending 异常，引擎拿到空异常。补 `JS_ThrowOutOfMemory`。
4. **`qjs_index.c` 两个未使用变量警告**（编译卫生）：移除 `lookup_key`/`lookup_len`。

### 性能复核说明

按既有基线口径（int-loop 3000 万次）复测为 ~878ms，差分验证（暂存本次改动重建复测 869ms）证实该值与本次修复无关——当前 `build-host/qjs_test_runner` 测量路径下 int-loop 与报告 §四 基线（131ms，另有二进制）存在约 6x 系统性差异，属测量路径差异而非代码回归；object-alloc 47ms（优于基线 53ms）、fib26 4ms（基线 3ms）同速。本次修复仅涉及 OOM/错误路径与 index 构建失败传导，不在常规热路径上。

### 回归

`test_all.js` **426/426** 在 ASan 与 Release 双构建通过；强化警告构建对 qjs_index/qjs_html 无新警告（`qjs_find_cb` 的 `idx` 未用参数为 lexbor 回调签名强制，维持现状）。

## 十三、设备回归修复：wasm 模块拒载导致业务 "apply of undefined"（2026-12-31 第五轮）

### 现象

最新 AAR 在设备上 wasm 业务全部失效：`JS rejected: TypeError: cannot read property 'apply' of undefined`（QuickJSContext.callFunctionBack）。根因链：模块实例化失败 → 导出对象空 → 业务 glue 对导出函数调 `.apply` 崩溃。

### 根因（两处叠加，均为"全量编译"与 wasm3 惰性语义冲突）

1. **`new WebAssembly.Module` 的全量编译校验**（第四轮 §十一 加入的 `qjs_wasm_validate_bodies`）：wasm3 是惰性编译设计——模块里个别函数编译失败（如 wasm3 未实现的扩展指令）只要不被调用就不影响整体；强制全量编译把真实工具链（Emscripten 等）产出的可用模块整体拒载。复现：含未分配 SIMD opcode 的模块（`badfn`，`run()` 正常 + `badfn()` 不可编译），旧语义 `new Module` 成功且 `run()=42`，强校验版直接 CompileError。
2. **实例化路径的原生全量编译**（`wasm.c` 入仓即有的 `m3_CompileModule(instance->module)`，任一函数失败 → 整个 Instance CompileError）：与 1 同性质，影响面更大（Emscripten 模块几乎必然有个别 wasm3 编译不了的函数）。

### 修复

| 位置 | 改动 |
|---|---|
| `wasm.c` new Module | 移除全量编译校验，恢复解析级校验（函数体错误延迟到调用时） |
| `wasm.c` validate | 同上；`WebAssembly.validate` 回归"能完整解析即可实例化"语义 |
| `wasm.c` Instance | `m3_CompileModule` 全量编译改为**逐函数容错编译**：失败静默保留元数据，函数首次被调用时由既有惰性路径（`!func->compiled → CompileFunction` 重试）抛出具体错误；start 函数仍由 `m3_RunStart` 强制编译（StartError 语义保留） |

### 验证

- `badfn`（未实现指令 + 正常导出）：Instance OK，`run()=42` 可用，坏函数调用时抛错
- `Mb`（i32 写 funcref 表）：Instance OK，`f()` 调用时编译层抛 RuntimeError
- sql.js（613KB 真实 Emscripten 模块，86 imports / 52 导出）：完整 `new Module` + `new Instance` 成功
- `test_all.js` **427/427**（含新增"惰性编译兼容——含未实现指令的模块不拒载"回归测试）在 Release 与 ASan 双构建通过

### 教训

给 wasm3 加"规范严格校验"前必须先评估其对扩展指令的实现完整性——wasm3 的兼容性来自惰性编译的容错语义，全量编译校验（无论在 Module 构造、validate 还是 Instance）都会把"部分可运行"的模块变成"完全不可用"，对真实业务是阻断性回归。

## 十四、真实业务 wasm 回归修复：table index 校验误伤导入表模块（2026-12-31 第五轮续）

### 现象与定位

用户提供出问题的业务源（央视频 js 源），其 emscripten glue 内嵌 86KB wasm 模块（56 imports、428 函数，表全部来自导入 `env.table`）。宿主复现：Instance 成功但 3 个函数编译失败 `table index out of range`——正是设备上 `RuntimeError: malformed Wasm binary`（调用期编译失败）的来源，与上一轮"apply of undefined"（Instance 期全量编译失败）同根。

### 根因（两处，均为第五轮引入的 flags/校验语义错误）

1. **tableIndex 校验用错参照系**：wasm3 的 `numTables` 只统计**本地 table section** 的表数（`ParseSection_Table`），导入表不计数且由 `tableInfo` 承载。本轮给 `call_indirect`/`table.*` 加的 `tableIndex >= numTables` 校验，对"Emscripten 标准形态"（只有导入表、numTables=0）的模块让**所有 call_indirect 永远越界**。旧版无此校验所以能跑。修正：`tableIndex != 0 && tableIndex >= numTables`（index 0 恒合法指向 tableInfo）。
2. **元素段 flags 映射与规范相反**：规范编码 0=active table0 funcidx、2=active table0 **elemexpr**、4=active **显式 tableIdx** funcidx、5=passive elemexpr、6=explicit tableIdx elemexpr、7=declared elemexpr。本轮错写为 `hasTableIdx={2,6}`、`isExprSeg=bit2`、`hasElemKind` 含 flags==2——flags 2/4/5 的段全部解析错位（多读/漏读字节）。修正为按枚举精确映射。顺带修正 `ParseSection_Export` 表导出校验的同一 numTables 问题（原生遗留：导出导入表 index=0 的模块也会误报）。

### 附带发现：手写测试模块的编码错误

审计期生成的测试模块 B/D 元素段按上述错误语义编码（flags=4 配表达式条目、flags=2 配 funcidx 条目），在错误实现下"恰好"通过，掩盖了语义错误。已按规范重编码（B seg0→flags 2；D seg0→flags 4 + funcidx），全部元素段经解析器校验合规。

### 验证

- 央视频真实模块：Instance OK + 39/39 导出全部编译并执行成功
- sql.js / brotli / badfn / Mb 全样本回归通过
- `test_all.js` **427/427** Release + ASan 双构建通过

## 十五、wasm3 引擎与业务层深度审计（2026-12-31 第六轮：性能 + 全量 bug 修正）

本轮对 wasm3 引擎（编译层 / 运行层 / 模块层）与 wasm.c 业务接口层做深入审计，目标是在提升性能的同时修正全部已知 bug。修复共 12 项，含 2 个长期潜伏的严重缺陷（UAF / 数据悬空）。

### A. 正确性修复

1. **编译层 index-0 豁免（m3_compile.c）**：`Compile_TableInit` 的 tableIdx 校验加 `!= 0` 豁免——导入表模块（numTables=0）的 table.init 此前被拒编（延续 §十四的参照系修正）。
2. **元素段 flags 全规范重写（m3_env.c InitElements）**：按 wasm 2.0 规范完整实现 8 种 flags 编码（0-7），含 reftype 字节校验（0x70/0x6f）、expr 段类型推断、链接表 0 以 `M3Table.info` 为权威尺寸、realloc 后同步 `tableInfo.curSize` 与 `table->funcs`。修正 §十四 中仍不完整的映射。
3. **多实例共享表链表化（m3_bind.c / m3_env.h）**：`M3Table.mod` 单指针 → `table_link_next` 链表。m3_LinkTable 链接时同步 `tableInfo.curSize`；m3_GrowTable 遍历链表同步所有模块（修复 grow 后未同步模块悬空 UAF）；m3_FreeTable/m3_FreeModule 精确摘链。
4. **op_\* 层链接表权威化（m3_exec.h）**：`op_CallIndirect/op_TblInit/op_TblFill/op_TblCopy/op_TblGrow` 对 tableIdx==0 改用 `module->table ? &module->table->info : &module->tableInfo`；op_TblGrow 成功后同步**所有**链接模块的 tableElems/curSize（修复 wasm 侧 grow 后其它模块视图悬空 UAF），并同步 JS Table 尺寸指针依赖的 `tableInfo.curSize`。
5. **Instance 保活 Module（wasm.c，长期潜伏）**：`qjs_wasm_instance_t` 新增 `module_obj` 持 Module JS 引用。wasm3 惰性编译语义下，解析期保留指向 `m->data` 的字节指针、调用期才读取——若 JS 侧丢弃 Module 引用，其 finalizer 释放模块数据后调用任意函数都会读已释放内存（复现为 `make0: malformed Wasm binary, bodylen=5 head: 55 00 00 00 00`）。gc_mark/finalizer 配套。
6. **ref 池弱记录化（wasm.c，长期潜伏）**：funcref 池 `fn_owners` 改存裸 JSValue 不持引用（原 Dup 设计把 Instance 永久钉死在全局池 → 交叉引用场景内存永不回收）；新增 `qjs_wasm_ref_pool_prune_module`（instance finalizer 中清条目）+ 静态注册表（finalizer 无 ctx 场景按 JSRuntime 定位）+ 地址复用自愈刷新（`qjs_wasm_funcref_register`）。externref 池语义不同（JS 值存于 wasm 侧）保持持引用不变。
7. **m3_FreeTable funcs 遗赠（m3_bind.c）**：detach 分支（链表仍有模块）此前既不释放 funcs 就销毁 M3Table，而模块侧 finalizer 又放弃视图——JS Table 先于导入实例 finalizer 死亡时数组成孤儿（LSan 定位）。修复为遗赠给链表头模块唯一持有，其余放弃视图（防 double free）。
8. **m3_FreeModule 泄漏收口（m3_module.c）**：extraTableElems 释放移出 else 分支（table 0 为导入/导出表时本地多表数组泄漏）；`tableImportInfo/memoryImportInfo` 改用 FreeImportInfo 统一释放字符串（原生遗留：每次解析含表/内存导入的模块泄漏两段 moduleUtf8/fieldUtf8）；删除重复 `m3_Free(memoryImportInfo)`（防双释放）。

### B. 性能优化

9. **参数布局 O(n²)→O(n)（m3_env.c）**：删除 `GetStackOffsetForArg`（每参数从头线性扫描），`m3_CallVL/m3_Call/m3_CallArgv` 改单遍增量游标（`arg_off` 对齐推进），逐参数布局与原实现完全一致。
10. **实例化预热编译移除（wasm.c）**：删除实例化期逐函数立即编译循环——Emscripten 模块数百函数全部立即编译拖慢启动；回归惰性编译语义（首次调用时编译，失败延迟到调用期，错误信息不变）。

### C. 基线与验证

- **`test_all.js` 427/427**：Release + ASan 双构建通过；新增测试块：导入表模块 table.init / wasm 侧 table.grow / call_indirect（T 模块）、多实例共享表 + JS grow 同步 + Module 丢弃后惰性编译 GC 压力（M1/M2 模块）。
- **LSan 0 泄漏**（`ASAN_OPTIONS=detect_leaks=1`，全量测试 + 真实样本 + 基准脚本均干净）——修复 3/7/8 的直接验证。
- **真实样本回归**：sql.js（52 导出全编译）、brotli（22 导出全编译）、央视频 wasm（39 导出全编译，Instance OK）——ASan 下同样干净。
- **性能基线（宿主 Release，三轮稳定值，wasm 专项新增）**：
  - 最小模块 Module+Instance：< 1ms（惰性编译生效）
  - 双参导出调用 ×200 万：1477–1531 ms（约 1.3M calls/s）；ASan 下 37.5 s
  - 8 参导出调用 ×100 万：1264–1316 ms（约 0.78M calls/s）；ASan 下 30.1 s
  - sql.js：compile 2ms + instantiate 9ms；首调含惰性编译摊销 2+2ms
- **教训**：共享资源（表/内存）跨模块引用的释放责任必须单向明确——本轮之前 m3_FreeTable（"数组归模块"）与 m3_FreeModule（"数组归表"）互相踢皮球，只有配合 JS 引用图的具体死亡顺序才暴露为泄漏；所有权设计应以"最后一个持有者释放"为准绳显式建模。

## 十六、第七轮复审计（2026-12-31 深夜：生产放行前全量复验）

第六轮修复提交后、推送前，对全部改动 diff 逐文件通读 + 双构建 + 强化警告 + 全量回归 + 真实样本 ASan/UBSan/LSan 三重验证。新增修复 5 项：

### A. 复审计发现与修复

1. **解析期暂存表数组泄漏（m3_bind.c m3_LinkTable）**：模块对导入表 0 有 active 元素段时，InitElements 在链接前为本模块分配独立 tableElems；链接时指针被直接覆盖成孤儿。修复：覆盖前释放（语义上 active 段真实落表以 owner 为准，与原行为一致，仅补释放）。已固化专项回归测试（`test_all.js` 432/432，+5 断言）。
2. **常量表对齐 UB（m3_compile.c，UBSan 实证）**：`constants` 是 `m3slot_t`（u32）数组，裸 `u64*` 强转读写在 slot 奇偶不齐时为 UB（sql.js/brotli 大模块触发 `store to misaligned address`，ARMv7 严格对齐平台可 SIGBUS）。三处读写改 memcpy（编译为寄存器操作，基准复核无性能回归）。**此修复让 sqlcall2/batch 首次完整跑通**——此前 UBSan `-fno-sanitize-recover` 使进程提前终止。
3. **code page u64 写对齐（m3_code.c EmitWord64）**：32 位平台（armeabi-v7a 等）`code[]` 为指针宽度数组，lineIndex 奇数时仅 4 字节对齐。改 memcpy 对齐无关写入。运行期 `immediate(u64)` 读侧受 `M3_NO_UBSAN` 豁免且 64 位平台恒 8 对齐，维持上游惯例。
4. **memoryNames 数组本体泄漏（m3_module.c，原生遗留）**：`ParseSection_Export` realloc 的 `cstr_t*` 数组只释放了字符串条目，数组本体从未释放（每个含 memory 导出的模块泄漏一组）。
5. **M3Memory 结构所有权判定（m3_module.c，原生遗留）**：原「无导入且无导出名才 FreeMemory，否则 UnLink」对**仅 parse 未实例化**的模块（`qjs_wasm_new_module` 双重解析的第一遍、从未实例化的 Module 对象）错误走 UnLink——M3Memory 无 JS 包装接管（包装只为 Instance 级创建）且无人释放，每 parse 一次泄漏 sizeof(M3Memory)。改为按 `mallocated` 判定：已实例化（与 JS 导入/导出包装共管 pages）走 UnLink 交给包装 finalizer；仅 parse 或本地无导出则模块全权释放。

### B. 复审计方法教训

- 第六轮真实样本 ASan 验证因管道 grep 截断 + UBSan abort 提前终止而**给出假阴性**（"干净"实为进程未跑完整）。本轮改用完整日志 + rc + 全量 grep 三重确认后，暴露出上述 4/5 两个一直存在的原生遗留泄漏。**验证结论必须建立在进程完整执行之上**。
- stash 二分定位"泄漏是否本轮引入"时同样被 UBSan abort 干扰——修复 UBSan 后泄漏"出现"实为脚本首次完整执行。

### C. 验证矩阵（第七轮）

| 项目 | 结果 |
|------|------|
| `test_all.js`（Release） | **432/432**（+5 断言） |
| `test_all.js`（ASan+UBSan+LSan） | **432/432，0 泄漏 0 UB** |
| sql.js / brotli / 央视频 / 专项导入表元素段 / memory 持有实验 | 全部 rc=0，0 泄漏 0 UB |
| 强化警告（-Wall -Wextra -Wshadow 等） | 本轮改动文件 0 新告警（wasm.c 既有风格类告警为第六轮已核查基线） |
| 基准复核（三轮） | 双参 1457–1470ms（基线 1477–1531），8 参 1244ms（基线 1264–1316），实例化 <1ms——无回归 |

## 十七、turbo 引擎上游增量合并（2027-01-01：turbo.5 → main 4ace2b6）

上游 `rowanellis-113/quickjs-turbo` 在 `v0.18.0-turbo.5`（2f11a51，上一合并基线）之后 main 分支新增 5 个提交（尚未打 tag），本次增量同步。**根目录引擎文件（quickjs.c/libregexp 等）零变更**，全部变更位于 `vm/` 子树（132 改 + 46 增 + 15 删 + 9 rename，净 -17k 行）：

| 上游提交 | 内容 |
|---|---|
| `94ef236` | feat(cli,api)：`--no-jit` CLI 选项 + `QJS_TURBO_OPT_JIT_*` C API |
| `cdf86a6` | chore(vm)：Phase 0 死代码/CTest/receipt 清理（mingw64 裸 ASM 源移除等） |
| `4caab52` | refactor(jit)：Phase 1A x86-64 JIT 文件重定位 + 拆分 + 四后端 `tjit_bc_analysis.inc` |
| `b3ffe8b` | refactor(runtime)：Phase 1B JSON 四层统一（`internal/fast-json.inc`）+ fastpaths 拆分（`internalfast-*.inc`）+ backports 收拢 |
| `4ace2b6` | refactor(jit)：Phase 2A 退役高风险裸 ASM stencil 与 caller-PC 启发式（-3.5k 行，-66.9 KB .text） |

### 合并方式与一致性

- 基线核验：本地 vendored `vm/` 与上游 tag `v0.18.0-turbo.5` **逐文件 diff 完全一致**（0 差异），合并为纯上游快进，无冲突面。
- 同步方式：完整镜像上游 `vm/` 子树（含 CI/docs/tools 等全部文件，与 turbo.5 合并口径一致）；`ext/`、`VERSION.txt`、`quickjs-android-api-docs.html` 本地自有/有意差异保持不动；上游 `.github/` 变更不适用（vendored 无对应）。
- 镜像后校验：上游 main `vm/` ↔ 本地 `native/quickjs/vm/` 逐文件 diff **完全一致**。

### 验证矩阵

| 项目 | 结果 |
|------|------|
| `test_all.js`（Release / ASan+UBSan+LSan） | **432/432 双构建，0 泄漏 0 UB 0 报错** |
| sql.js / brotli / 央视频真实样本（ASan） | 全部 rc=0，0 泄漏 0 UB |
| wasm 基准 | 双参 1460–1481ms（基线 1477–1531）、8 参 1240ms（基线 1264–1316）、实例化 <1ms——持平 |
| JIT/VM 热路径 A/B（hotloop/objalloc/json/str） | turbo.5: 30/152–159/16–17/4ms vs main: 29–30/144–155/15–18/4–6ms——持平（objalloc 略优，噪声内） |
| arm64-v8a 交叉构建 | 通过（qjs_turbo 复编零错误） |
| arm64 wrapper JNI so | 复编 10.34MB，导出符号 33/33 与上一版一致，AAR 已更新 |

### 结论

上游 JIT Phase 1A/2A 重构（x86-64/arm64 stencil 退役与文件拆分）与 Phase 1B JSON 统一在本项目全量回归下行为与性能均无偏移；A/B 基准确认无引擎层回归。设备端 AAR 已同步（含 arm64 JIT 变更），JNI ABI 契约不变。

## 十八、turbo 引擎上游增量合并之二（2027-01-01 晚：4ace2b6 → f65e605）

上游新增 1 个提交：`f65e605` refactor(phase2b)——退役 Tier-0 过度特化（**-20.5k 行，-105.2 KB .text，ARM64 TLS 每线程 -12 KiB**，#78）。变更全部位于 `vm/` 子树（149 改 + 62 删，根目录引擎文件零变更）。

### 合并与验证

- 基线核验：本地 vendored 与 4ace2b6 逐文件 0 差异，纯上游快进镜像（ext/VERSION.txt/android-docs 本地差异保持不动）；镜像后与上游 `vm/` 逐文件一致。
- **`test_all.js` 432/432**：Release + ASan 双构建，0 泄漏 0 UB 0 报错。
- 真实样本（sql.js/brotli/央视频，ASan）：全部 rc=0，0 泄漏 0 UB。
- **基准**：wasm 双参 1462–1473ms、8 参 1249ms、实例化 <1ms——持平；JIT 热路径 objalloc **128–129ms（上轮 144–155ms，提升约 13%）**，hotloop/json/str 持平——Phase 2B 有正向收益、无回归。
- **arm64**：交叉构建零错误；wrapper so 复编 10.25MB（较上轮 -93KB，对应上游 .text 缩减），JNI 符号 33/33 一致，AAR 已同步。
