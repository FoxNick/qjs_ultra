/*
 * qjs_vm_accel.h - qjs_ultra VM 加速层（可插拔、ABI 保持）
 *
 * 设计约束（对应用户「铁律」）：
 *   1. 不照搬 quickjs-turbo / quickjs-ng 的 register-frame ASM VM 代码；
 *      本层是针对 qjs_ultra 自身栈式 VM + JSShape 布局的全新实现。
 *   2. 深度依赖 qjs_ultra 引擎：IC guard 直接使用 JSShape.hash_table /
 *      JSShapeProperty.atom，运行时结构来自引擎本身。
 *   3. 无收益保持原样：编译期 QJS_VM_ACCEL=0 或运行时 qjs_accel_disable()
 *      即回到引擎原始路径，行为逐位一致。
 *   4. 不破坏稳定与精度：IC 不持有 GC 指针（只缓存 prop 索引 + atom），
 *      每次命中都重新校验 shape->hash_table 链首，miss 立即回退慢路径；
 *      仅加速只读 monomorphic 属性读取，不参与任何写/删除/原型变更路径。
 *
 * 加速对象：解释器 OP_get_field / OP_get_field2 / OP_get_length 的
 * find_own_property 哈希链遍历（属性读是 JS 热点，turbo 的 Property IC
 * 亦针对此处；本实现用 qjs_ultra 的 shape 布局重新设计）。
 */
#ifndef QJS_VM_ACCEL_H
#define QJS_VM_ACCEL_H

#include <stdint.h>
#include <stddef.h>

#ifdef __cplusplus
extern "C" {
#endif

/* 运行时开关：1=启用（默认），0=禁用，回到引擎原路径 */
void qjs_accel_set_enabled(int enabled);
int  qjs_accel_is_enabled(void);

/* 清空所有 IC 条目。GC 或大批量属性变更后可调用；平时形状不可变无需调用。 */
void qjs_accel_ic_flush(void);

/* 统计（诊断/基准用） */
typedef struct QJSAccelStats {
    uint64_t ic_hits;
    uint64_t ic_misses;
    uint64_t ic_disabled;
} QJSAccelStats;
void qjs_accel_get_stats(QJSAccelStats *out);

#ifdef __cplusplus
}
#endif

#endif /* QJS_VM_ACCEL_H */
