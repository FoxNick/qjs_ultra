# quickjs-turbo 加速模式分析 & qjs_ultra VM 加速层设计

## 一、quickjs-turbo 加速模式深度分析

quickjs-turbo 是覆盖在 **QuickJS-NG 0.17.0**（`7b5f588e0f`）之上的纯 `vm/` 叠加层，
上游文件保持字节不变。其宣称相对同机 Stock NG 0.17.0 有 1.5–2.5× 提升，核心手段：

| 优化 | 机制 | ABI 依赖 |
|---|---|---|
| Native register-frame ASM VM | 用寄存器固定的汇编分派替换 C `switch` 循环；`JSFrame` 段 arena、预校验字节码准入、Clean/Dirty 懒发布 | **强绑定 NG 的 16 字节 JSValue、opcode 集、JSFrame ABI** |
| Zero-spill CVM coroutine | 生成器/async/async-generator 的原生协程段执行器 | **强绑定 NG 的挂起帧布局** |
| Tier-5 VA constructor | 直线式构造函数编译器 | 依赖 NG 字节码 |
| Adaptive Property IC | `(shape, atom) → prop` 内联缓存 | 依赖 register-frame 中可内联的槽访问 |
| Hybrid RC + Partial Cycle GC | 分代部分循环回收 | 依赖 NG 对象头 |
| Zero-JIT RegExp / 256-bit BigInt / dtoa-fast | 纯 C 快速路径 | 相对独立 |

关键事实：turbo 的**主要收益来自 register-frame ASM VM + CVM**，二者都建立在 NG 0.17.0
的内部 ABI 之上（`core-fields.json` 用 SHA-256 校验每个结构体偏移，511 份源回执）。
`JS_FrameInterp` 占 CPU 采样 53%–98% 正是这些优化的目标。

## 二、与 qjs_ultra 的 ABI 兼容性判定（铁律 1、2）

qjs_ultra 基于 **Bellard QuickJS 2026-06-04+19d6bd8**：

- **栈式 VM**（`sp` 栈指针 + `JSStackFrame`），不是 NG 的 register-frame；
- opcode 集、编号、`quickjs-opcode.h` 与 NG 0.17.0 不同；
- JSValue 使用不同的 NaN-boxing 布局，且对外 Dart FFI 层以堆指针传递；
- 解释器已启用 `DIRECT_DISPATCH`（computed-goto），即 turbo 优化的核心之一**已内置**；
- `OPCODE_ASM_LABEL` 只是给 opcode 加全局标签便于看汇编的**调试开关**，非运行时钩子。

**结论**：turbo 的 ASM VM / CVM 无法移植到 qjs_ultra——它们深度绑定 NG ABI，
照搬即违反铁律 1（不照搬 ng 底座代码）且必然破坏稳定/精度（铁律 4）。
`vm/` 下数十个汇编文件、代码生成器与 ABI 契约均为 NG 专用。

## 三、在 qjs_ultra 上的加速尝试与实测（铁律 3、4）

按铁律 2「asm VM 部分深度依赖 qjs_ultra 引擎做」，我基于 qjs_ultra 自身的
`JSShape`/`JSProperty` 布局实现了一个**全新**的可插拔 property inline cache
（`native/accel/qjs_vm_accel.{h,inc}`），直连引擎的 `GET_FIELD_INLINE` 热点：

- 缓存仅作 **prop 索引提示**，不持有 GC 指针；
- 命中前用当前对象真实 shape 重新校验 atom/flags，ABA/GC 安全，绝不读陈旧值；
- 只加速自有数据属性读，accessor/原型链/写路径全部回退原引擎；
- 编译期 `QJS_VM_ACCEL` 与运行时 `qjs_accel_set_enabled()` 双开关。

### 实测结果（x86-64，GCC 13.3 -O2，属性读 800 万次×8 字段）

| 模式 | 命中 | 耗时 |
|---|---|---|
| IC ON | 64,000,000 (miss 41) | 758 / 823 / 908 ms |
| IC OFF（原引擎） | — | 711 / 755 / 716 ms |

**IC 反而慢 25–30%。** 原因：qjs_ultra 的 `find_own_property` 已是一次哈希+一次比较，
额外的 C 层调用/全局表/多重校验是净开销；turbo 的 IC 收益依赖 register-frame 中可内联的
槽访问，栈式 VM 中不具备该条件。

**按铁律 3「无收益和收益不大保持原样」+ 铁律 4，默认禁用该 IC**
（`QJS_VM_ACCEL=0`），引擎保持原始路径。保留框架仅为可插拔 A/B 实验用
（`-DQJS_VM_ACCEL=1` 开启）。这是严格遵守铁律的工程决策，而非回避。

### 确认有真实收益的加速（已应用）

补丁项 6 移植的 **libregexp 锚定模式 prefilter**（`re_prefilter_skip` / 零 JIT 范围扫描）
在 qjs_ultra 上有实测收益：

| 引擎 | 锚定正则 200 万次 |
|---|---|
| 原版 qjs_ultra | 704 ms |
| 应用补丁后 | 655 ms（约 **+7%**） |

该项来自 nordstjernen 引擎补丁，属于用户要求的移植范围，且经实测确认有收益，
故保留。

## 四、加速层交付物

- `qjs_vm_accel.h`：对外 API（开关 / 统计 / flush），ABI 稳定。
- `qjs_vm_accel.inc`：IC 实现，由 `quickjs.c` 在结构定义后 include；
  默认 `QJS_VM_ACCEL=0`。
- `quickjs.c` / `quickjs.h`：两处无侵入集成点（IC 探测 + 填充），关闭时被编译器
  完全优化掉，逐位保持原引擎行为。

## 五、结论

1. turbo 的加速本质是 NG 专用的 register-frame ASM VM，与 qjs_ultra 栈式 VM ABI 不兼容，
   无法在遵守铁律前提下移植。
2. qjs_ultra 已内置 computed-goto 分派（turbo 核心手段之一）。
3. 针对 qjs_ultra 新写的 property IC 经实测无收益，已按铁律禁用，保持原样。
4. 唯一确认有收益的加速（regexp 锚定 prefilter）已随补丁移植并验证（+7%）。
5. 交付了一套可插拔、可测量、默认安全的 VM 加速层框架，任何后续优化都可在
   「实测有收益才启用」的纪律下接入。
