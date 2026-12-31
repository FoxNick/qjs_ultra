# WebAssembly 引用类型与 v128 完整支持

本次补全打通了 `funcref` / `externref` / `v128` 在 JS 与 wasm3 之间的双向直通，并同步补齐 wasm3 执行层分派、GC 根管理、表与全局的数据一致性。

## JS 侧表示

| Wasm 类型 | JS 表示 | 说明 |
|---|---|---|
| `funcref` | `WebAssembly.Function` 包装函数 / `null` | 与导出函数、`Table.get()` 一致；`null`/`undefined` 映射为 nullref |
| `externref` | 任意 JS 值 / `null` | 对象按身份去重，原始值按严格相等去重；`null`/`undefined` 映射为 nullref |
| `v128` | 16 字节 `Uint8Array` | 项目扩展表示，16 字节无损直通；不足 16 字节抛 `TypeError` |

## 各层改动

- `wasm3/m3_env.c`：新增 `GetStackOffsetForArg`，与 `CompileFunction` 的返回槽线性布局 + 参数槽对齐（v128 16 字节、其余 8 字节）严格一致；`m3_Call`、`m3_CallVL`、`m3_CallArgv`、`m3_GetResults`、`m3_GetResultsVL` 全部补齐三类的参数/结果分派，修复 `(v128)->i32` 这类混合签名的栈偏移错位。
- `modules/wasm.c`：
  - `nx__wasm_towebassemblyvalue` / `nx__wasm_tojsvalue` 补齐三类双向转换；
  - 新增按 `JSContext` 挂载的 GC 根池（全局对象隐藏不可枚举属性 + gc_mark/finalizer），externref 句柄映射 Dup 持有的 JSValue，funcref 把 `IM3Function*` 映射到所属实例对象，杜绝 GC 后悬空指针；句柄在 32 位平台上受 `uintptr_t` 宽度约束；
  - `callFunc` 参数/返回值缓冲按实际槽位计数分配与步进（v128 占 2 个 `uint64_t` 字）；
  - `qjs_wasm_imported_func` 的 `_sp` 按 v128 双槽步进；
  - `externref` 表的 JS `Table.get/set/grow` 与 wasm `table.get/set` 共用底层句柄数组，双向可见；
  - `WebAssembly.Global` 的类型白名单与默认值扩展至三类新类型；
  - wasm.js `callFunc` 通过 `funcInternalsMap` 解包/包装 funcref，与导出函数及 `Table.get()` 表示一致；
  - 实例创建时为模块全部函数（含未导出函数与导入函数）预登记 funcref owner，使 `ref.func` 返回的任意函数引用都能安全保活实例并包装为可调用对象。

## 生命周期与内存安全

- 根池中所有对象由 QuickJS GC mark 保护，在 runtime 销毁时由 finalizer 统一释放；
- externref 表与全局中写入的 JS 值在 wasm 代码覆盖后仍由根池持有（与既有表 `values` 数组的保守策略一致），不会出现悬空引用；
- v128 返回值使用 `JS_NewUint8ArrayCopy`，无共享缓冲；
- ASan + UBSan + LeakSanitizer 全量测试与 GC 压力测试零报告。

## 指令层支持

- 引用类型指令：`ref.null` (0xd0)、`ref.is_null` (0xd1)、`ref.func` (0xd2)、`select_t` (0x1c)、`call_ref` (0x14)、`return_call_ref` (0x15)、`call_indirect` (0x11，按实际 tableIndex 路由并校验表元素类型与函数类型)。
- 表指令：`table.get/set` (0x25/0x26)、`table.init/fill/grow/size/copy` (0xfc 0x0c..0x10)、`elem.drop` (0xfc 0x0d)，全部按 tableIndex 在最多 4 张表间路由。
- 元素段：完整支持 flags 0..7，其中 reference-types 引入的 `expr*` 段（flags 4..7，含 `ref.null extern`、`ref.func` 常量表达式）由 `EvaluateExpression` 逐元素求值；修正了被动段超过 64 条时的字节消费。
- SIMD：`0xFD` 指令族（含 `v128.const`、load/store、splat、lane、比较、算术、shuffle/swizzle/bitselect 等）在 slots 中执行，v128 占 4 个 32 位槽；JS 侧 16 字节 `Uint8Array` 与 lane 提取结果双向直通。

## 当前边界

- `return_call`、`return_call_indirect`、`return_call_ref` 与 wasm3 原有实现一致，按普通调用编译，尚未做尾调用栈帧复用优化。
- `call_ref` 采用与 `call_indirect` 相同的 `IM3FuncType*` 精确匹配（环境内等价签名已去重）；未实现 GC 提案的 struct/array 类型与子类型层次。

## 复审计修复（2026-12-31 指令层复审计）

- **table 立即数编译期校验**：`table.get/set/size/grow/fill/copy/init` 全部补上 tableIndex 越界检查；`table.set/grow/fill` 校验 ref 操作数类型与目标表元素类型匹配，`table.copy` 校验双表元素类型一致 —— 恶意模块无法再把 i32/externref 值注入 funcref 表（否则后续 `call_ref` 会解引用小整数导致崩溃）。
- **`table.init` 二进制立即数顺序**：按规范 `0xFC 0x0C` 后是 `elemIdx`（段序号）在前、`tableIdx` 在后，修正此前相反的解析顺序。
- **被动段按段序号落位**：被动元素段存储索引改为元素段中的序号（此前用压缩计数器），声明段（declarative）或超 64 段留下 NULL 洞由 `op_TblInit` trap，`elemIdx` 语义与规范一致。
- **`WebAssembly.validate` / `new WebAssembly.Module` 全量校验**：按规范在解析之外用 scratch runtime 编译全部函数体（不执行、不解析导入；成功后重置 `f->compiled` 防止悬空代码指针，实例创建时用真实 runtime 重新编译），函数体级类型错误不再漏检；`Compile_Call` 放宽未链接导入的误报（校验期产物即弃，类型检查照常进行）。
- **`table.get` push 类型按目标表元素类型**（此前固定读表 0 的元素类型）。

## 回归验证

`native/quickjs/ext/tests/test_all.js` 新增 38 条断言，覆盖 `call_ref`/`return_call_ref` 正常调用与 null/类型不匹配 trap、元素段 flags 4/5/6/7、`table.init`/`elem.drop`/`table.grow`/`table.fill`、多表 `call_indirect`、`select_t`、SIMD `i32x4.add`/`i32x4.extract_lane` 与混合签名栈对齐，以及复审计新增的恶意 `table.set`/跨类型 `table.copy` 拒绝、声明段+被动段混合 `table.init`、合法 funcref 写表后可调用；总计 415 条断言。ASan/UBSan/LSan 全量测试、GC 与生命周期压力测试零报告，Android NDK28 四架构 + NDK27 arm64 编译与 ABI 67/67 符号契约通过，引擎 blob 与上游 `v0.18.0-turbo.5` 保持 791/791 一致。
