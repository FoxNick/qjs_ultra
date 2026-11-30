# qjs_ultra 引擎补丁移植记录

底座：`hjdhnx/qjs_ultra`（QuickJS `2026-06-04+master-19d6bd8`）
来源：`nordstjernen-web/nordstjernen-sol-browser` 的 `src/quickjs-bellard`（基线 `e585640`）

按用户要求，**排除第 1-2 项**（Heap hardening cage/装箱/压缩指针、Browser hooks realm/CSP 等），
移植其余补丁。因两引擎基线相差约 5 个月上游提交且 `quickjs.c` 被硬化重写了数千行，
采用「逐项精准移植 + 编译/功能验证」策略，而非整文件替换（后者会破坏 qjs_ultra 的
`qjs_ext_install_all` 扩展集成与 ABI）。

## 已移植并验证

| 项 | 补丁 | 文件 | 验证 |
|---|---|---|---|
| 4 | Intl / Temporal 完整实现 | 新增 `intl/`(13) `temporal/`(16)，`quickjs.c` JS_NewContext 初始化 + 最小 locale hook，`quickjs.h` 声明，`ext/CMakeLists.txt` 编译项 | NumberFormat/Collator/Locale/Temporal.PlainDate 全部通过 |
| 4 | bcgen 字节码生成器 | 新增 `bcgen.c`（降级 hide-source flag 为可选，不引入 browser hook） | 编译 + 生成 .bc 成功 |
| 6 | regexp 16 位捕获组（255→65535）| `libregexp.c`, `libregexp-opcode.h`，含 RE_HEADER 布局 8→10 字节 | 300 捕获组测试通过 |
| 6 | regexp 锚定模式 prefilter 加速 | `libregexp.c`（+382 行 re_prefilter） | 锚定/基础/空后备正则通过 |
| 6 | regexp 零长度 memcpy 修复 | `libregexp.c` | 同上 |
| 3 | 分配器拒绝超大请求（SIZE_MAX 回绕）| `quickjs.c` 新增 `JS_MALLOC_MAX_SIZE`，`__js_malloc`/`__js_realloc` 检查 | 编译通过 |
| 3 | 作用域上限（>65534 报 SyntaxError）| `quickjs.c` `push_scope`/`next_token`/parse 状态字段 | 编译通过 |
| 3 | js_atod 指数钳制 | `dtoa.c` | 极端指数解析测试通过 |
| 3 | 数组通用循环轮询 watchdog（includes/indexOf/splice/sort/fill 等 13 处）| `quickjs.c` | 稀疏数组 + 各数组方法测试通过 |
| 3 | Android/bionic、FreeBSD malloc_usable_size 修复 | `quickjs.c` | 编译通过 |
| 3 | NetBSD/OpenBSD/DragonFly environ + sighandler_t 修复 | `quickjs-libc.c` | 编译通过 |

## 未移植（有意为之）

- **第 1 项 Heap hardening**：cage 装箱、`quickjs-cage.c/h`、`quickjs-cptr.h`、`quickjs-hardening.h`、指针字段压缩。
  按用户要求排除。硬化会重写 JSValue 布局与 ABI，与 qjs_ultra 的 16 字节 `JSValue`、`rt->ext_data`
  扩展挂靠、Dart FFI 堆指针 ABI 契约冲突。
- **第 2 项 Browser hooks**：CSP eval 拦截、realm/frame 函数、`JS_SetCanCompileStrings`、
  host-access 判定等。按用户要求排除。
  - 例外：`JS_GetDefaultLocale` 的**最小本地实现**（返回 "en-US" + 可注入 hook）是为让
    Intl/Temporal 独立工作所必需，不含任何 realm/CSP 逻辑。
- **第 3 项中被硬化耦合的 `js_trusted_mallocz`、`js_cptr` 相关字段检查**：属于 hardening 范畴。
- **第 5 项 realm/promise reactions、跨源 frame 隔离、IndexedDB OOM**：主体在浏览器绑定层
  （`src/js.c` 等），非 quickjs 引擎；引擎层 `Atomics.wait` 超时钳制经比对已在 qjs_ultra 基线中。
- **第 3 项 `capture_var` 的 var_ref_count 检查**：需改变函数签名（void→int）及 5 处调用点，
  触发条件为 65534 个捕获变量（实践极罕见），按「无收益保持原样」原则跳过。

## 验证方法

```sh
cmake -S native/quickjs/ext -B build-host -DCMAKE_BUILD_TYPE=Release -DQJS_BUILD_TESTS=ON
cmake --build build-host -j$(nproc)
./build-host/qjs_test_runner <test.js>   # 抛异常/非零退出 = 失败
```

## 追加：P0 内存泄露修复（真异步加固时发现）

- **`ext/quickjs_ext.cpp::qjs_ext_install_all()`**：该函数在每个 `JS_NewContext` 时调用，
  原实现每次 `m3_NewEnvironment()` 覆盖 `rt->ext_data` 而不释放旧 env。父子上下文
  （一个 runtime 多 context / isolate 模式）会泄露 N-1 个 wasm3 环境。
  修复为：先查 `qjs_ext_get_data(rt)`，已存在则复用，保证一个 runtime 只有一个 env，
  由 `JS_FreeRuntime → qjs_ext_free` 统一释放。ASAN 验证修复前每次泄露 1 个 env，修复后零泄露。
