# 异步 sp 源框架深度打磨报告（C 层 → 原生层）

> 范围：`qjs_final`（QuickJS Bellard/qjs_final + quickjs-turbo 后端）的异步 spider 适配框架
> 目标：从 C 层引擎内核到原生 Java 层，逐层消除异步链路中的卡死 / UAF / 污染 / 线程爆炸隐患
> 铁律：不崩溃、不卡死、不泄露、不改语义
> 验证：normal / ASAN / LSan 三套全绿

---

## 一、总览

按「自底向上」顺序推进，共 5 个阶段（#106–#110）：

| 阶段 | 层 | 核心改造 | 新增测试 |
|---|---|---|---|
| #106 | C 层 | deadline 驱动的异步泵送内核 | `AsyncDeadlineSuite` 12/12 |
| #107 | 原生层 | PendingPromise once 状态机 + 引擎优雅关闭 | `AsyncLifecycleSuite` 13/13 |
| #108 | 原生层 | 异步编排正确性（完成标志 / eval 超时兜底） | `AsyncOrchestrationSuite` 37/37 |
| #109 | 数据/API | 词法边界替换 / 类型错误上下文 / 共享调度池 | `ApiConsistencySuite` 16/16 |
| #110 | 全链路 | 三套验证 + 本报告 | — |

---

## 二、C 层：deadline 驱动的异步泵送内核（#106）

### 问题
旧 `pumpUntilIdle` 在**单次 JNI 调用**内跑最多 `128×64` 个 job。若某个 job 内含死循环（`while(true){}`），Java 侧的 `deadline` 要等 JNI 返回才有机会检查——**永远等不到**，异步事务永久卡死。

### 改法
1. `quickjs_interrupt.h/.cpp` 暴露单调时钟 `qjs_now_monotonic_ms()`。
2. `QuickJSIsolate` 增加执行预算 `execDeadlineAbsMs_`，`prepareExecution()` 优先用「距绝对 deadline 的剩余预算」重置中断 handler，预算耗尽给 1ms 让 handler 立即触发。
3. 新增 JNI 入口 `nativePumpUntilIdleBudget`：单次调用内用相对预算换算 C 层单调 deadline，每轮 `pumpJobs` 共享同一绝对 deadline。
4. 修复中断导致的 rejection 被误判为 JS 错误：`pumpJobs` 尾部若 `interrupted()` 为真，把 `takeUnhandledRejection` 的结果转为 `-2`（中断退出）而非 `-1`（JS 错误）。
5. Java 侧 `pumpUntilIdleBudget(ctx, maxTicks, budgetMs, status)`：`status[0]=true` 表示预算耗尽提前退出。

### 验证
`AsyncDeadlineSuite` 12/12（normal/ASAN/LSan）：死循环在预算处被中断、不误报异常、引擎可复用、20 次中断循环稳定、子 context 同样生效。

---

## 三、原生层：PendingPromise 状态机 + 引擎优雅关闭（#107）

### 问题
1. `PendingPromise` 无 once 门控——`resolve/reject/resolveObject` 可被多次调用。异步 HTTP 的「正常回调」与「超时兜底」竞态会 double-settle，迟到结果污染后续事务。
2. `callAsync/callAsyncRef` 的 Future 提交样板重复；`execute()` 在 close 竞态下抛 `RejectedExecutionException`，而 `out` Future 从未 complete → **调用方永久阻塞**。
3. `close()` 用 `shutdownNow()` 后立即 `isolate.close()`，正在执行的任务可能还在用 isolate → **UAF 窗口**。

### 改法
1. `PendingPromise` 加 `AtomicBoolean settled` CAS 门控，`resolve/reject/resolveObject` 统一 `trySettle()`，只有第一个调用生效；暴露 `isSettled()` 供诊断。
2. `QuickJsEngine` 收敛 `submitAsync(Supplier)` 模板方法：Future 纳入 `pendingFutures` 追踪集；`execute()` 失败立即 `completeExceptionally`，绝不留下悬挂 Future。
3. `close()` 五步：①`requestInterrupt` → ②`shutdownNow` → ③`awaitTermination`（有上限 `qjs.close.await.ms`，默认 3s）→ ④对未完成 Future `completeExceptionally` → ⑤`isolate.close()`。杜绝 UAF 与 Future 悬挂。

### 验证
`AsyncLifecycleSuite` 13/13（normal/ASAN/LSan）：多次 resolve 取第一个值、resolveObject 不被覆盖、8 线程并发 settle 结果确定、close 后 resolve 不崩溃、close 幂等、中断后引擎可复用。

---

## 四、原生层：异步编排正确性（#108）

### 问题
1. `callAsyncInline` 用「`__spider_ret != null`」判定事务完成。源接口**合法返回 undefined/null** 时该值恒为 null，导致每次都要跑满 `timeoutMs`（如 10s）才返回——**确定的接口卡顿**。
2. `setEvaluationTimeout` 从未被调用：eval 阶段（body 顶层同步死循环）在 deadline 计算之前就卡住，无任何超时保护。
3. 子 context 销毁后的句柄失效 / shared function 解绑——经核对已有 `purgeRefsOf(ctx)` + `unbindCallbacksOfLocked(ctx)` 正确实现，无需改动。

### 改法
1. **`__spider_done` 完成标志 + 事务 token**：async IIFE 用 `try/finally` 无条件写入唯一 token 到 `__spider_done`；Java 侧只认本次 token（旧事务残留 job 写入旧 token 不误判）。done 后即便 ret 为 null 也立即返回。
2. **剩余预算下推**：每轮用 `pumpUntilIdleBudget(ctx, 128, remainingMs, status)`，job 内死循环在 deadline 处被中断。
3. **eval 超时兜底**：事务期间 `setEvaluationTimeout(timeoutMs)`，finally 复位 0（不污染后续同步 evaluate / module 编译）。eval 与 pump 两阶段都有超时保护，`prepareExecution` 中 budget deadline 优先级更高，两者不冲突。

### 验证
`AsyncOrchestrationSuite` 37/37（normal/ASAN/LSan）：
- undefined / 无返回值 / await undefined 场景均 <1500ms 返回（旧逻辑需 5000ms 跑满超时）
- 正常值语义不变、异常路径原样抛错、异常后复用、20 次混合事务 token 不串扰
- eval 阶段同步死循环在 800ms 处被中断、引擎存活

---

## 五、数据直通与 API 一致性（#109）

### 问题与改法
1. **`rewriteSpiderToken` 词法边界**（`SpiderModuleLoader`）：旧 `String.replace` 无差别替换，会误伤字符串字面量与注释里的同名文本。改为字符扫描器，跟踪 `'`/`"`/`` ` `` 字符串与 `//`/`/* */` 注释，只在代码态且满足标识符边界时替换。左右边界分开：左边界排除 `.`（防 `globalThis.` 前缀重复替换），右边界允许 `.`（属性访问合法）。
2. **`JsInterfaceProxy` 类型错误上下文**：`coerce` 结果在 Proxy 层 cast 失败抛裸 `ClassCastException`。改为先校验 `wrap(ret).isInstance(adapted)`，失败抛带「接口名.方法名() + 实际类型 + 期望类型」的 `QuickJSException`。primitive 用 `wrap()` 映射到包装类。
3. **`Global.setTimeout` 共享调度池**：旧实现每次 `new Timer(daemon)`，高频源（轮询/重试）创建成百上千 Timer 线程。改为类级单一 `ScheduledExecutorService`（2 线程 daemon），任务异常隔离语义不变，引擎拒绝时立即释放 JSFunction 副本。

> 说明：`OverloadDispatcher` 的 null→primitive 判断经核对已有 `f.isPrimitive() ? -1 : 5` 正确处理；drpy init 失败已有 `loadError()` 出口，不再重复引入 `__SPIDER_INIT_ERROR__`。

### 验证
`ApiConsistencySuite` 16/16（normal/ASAN/LSan）：13 项词法边界用例（代码态替换 / 三种字符串 / 两种注释 / 已有前缀 / 转义引号 / 非边界 / null / 混合）、3 项类型错误上下文（抛错 + 方法名 + 期望类型）。setTimeout 功能回归由 `SpiderRestoreSuite` 覆盖。

---

## 六、全链路验证

### normal 全套（`build.sh normal`）
- 全部既有套件通过：功能 21/21、并发 33/33、http 配置 16/16、HTTP 方法 29/29、真实 HTTP 24/24、JS 错误 34/34、综合加固 27/27、句柄 API 53/53、注入形参 10/10、原版结构 10/10、binding 22/22、app 衔接 8/8、签名消歧 13/13、接口代理 21/21、黑名单 importClass 44/44
- 新增套件：`AsyncDeadlineSuite` 12/12、`AsyncLifecycleSuite` 13/13、`AsyncOrchestrationSuite` 37/37、`ApiConsistencySuite` 16/16
- 压力测试：`SpiderAdaptLeak` 500 轮 PASS、`HardeningStress` 300 轮 PASS、`JSHandleStress` 200 轮 PASS，零 RSS 增长
- 结论：`NORMAL_EXIT=0`

### ASAN 全套（`build.sh asan`）
- 4 个新套件在 ASAN 下全部运行：`AsyncDeadlineSuite` 12/12、`AsyncLifecycleSuite` 13/13、`AsyncOrchestrationSuite` 37/37、`ApiConsistencySuite` 16/16
- 零 `AddressSanitizer` 错误；`SpiderAdaptLeak` / `HardeningStress` / `JSHandleStress` 压力测试 PASS
- 结论：`ASAN_EXIT=0`

### LSan 全套（`build.sh lsan`）
- 4 个新套件在 LSan（detect_leaks=1）下全部运行：`AsyncDeadlineSuite` 12/12、`AsyncLifecycleSuite` 13/13、`AsyncOrchestrationSuite` 37/37、`ApiConsistencySuite` 16/16
- 零 LeakSanitizer 报告；压力测试 PASS
- 结论：`LSAN_EXIT=0`

### 汇总
| 验证模式 | 退出码 | 新套件 | 内存错误 |
|---|---|---|---|
| normal | 0 | 12+13+37+16 全绿 | 零 RSS 增长 |
| ASAN | 0 | 全绿 | 零 AddressSanitizer 错误 |
| LSan | 0 | 全绿 | 零 LeakSanitizer 报告 |

**结论：C 层到原生层的异步 sp 源框架打磨完成，全程零崩溃、零卡死、零泄露、语义无回归。**

---

## 七、改动文件清单

| 文件 | 改动 |
|---|---|
| `native/cpp/quickjs_interrupt.h/.cpp` | 暴露单调时钟 |
| `native/cpp/quickjs_isolate.h` | 执行预算 / budget 泵送 / 中断 rejection 识别 |
| `native/cpp/quickjs_isolate_jni.cpp` | `nativePumpUntilIdleBudget` 入口 |
| `wrapper-android/.../QuickJSIsolate.java` | PendingPromise CAS 门控 / pumpUntilIdleBudget |
| `wrapper-android/.../QuickJsEngine.java` | submitAsync / 优雅关闭 / 完成标志 / eval 超时 |
| `wrapper-android/.../JsInterfaceProxy.java` | 类型错误上下文 + wrap() |
| `wrapper-android/.../Global.java` | setTimeout 共享调度池 |
| `wrapper-android/.../SpiderModuleLoader.java` | 词法边界替换 |
| `spider_adapt/build.sh` | 4 个新测试套件接入 normal/ASAN/LSan |
| `spider_adapt/tests/AsyncDeadlineSuite.java` | C 层 deadline 12 项 |
| `spider_adapt/tests/AsyncLifecycleSuite.java` | 生命周期 13 项 |
| `spider_adapt/tests/AsyncOrchestrationSuite.java` | 编排正确性 37 项 |
| `spider_adapt/tests/ApiConsistencySuite.java` | API 一致性 16 项 |
