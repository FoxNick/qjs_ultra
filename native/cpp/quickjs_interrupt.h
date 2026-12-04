/*
 * quickjs_interrupt.h - QuickJS 执行中断/超时支持
 *
 * 基于 JS_SetInterruptHandler() 实现，handler 只读取 atomic 字段，
 * 开销极低且跨线程安全（请求线程仅设置标志位，不访问 context/JNIEnv）。
 *
 * Copyright (C) QuickJS Native 项目 contributors
 */
#ifndef QUICKJS_INTERRUPT_H
#define QUICKJS_INTERRUPT_H
#include <stdint.h>

/* 前向声明；包含此头文件前应已通过其他途径包含 quickjs.h */
struct JSRuntime;

/* 在 JS_NewRuntime() 之后安装 interrupt handler，返回 state 指针（NULL 表示 OOM）。 */
void *qjs_interrupt_install(JSRuntime *rt);

/* 在 JS_FreeRuntime() 之前卸载 handler 并释放 state。 */
void qjs_interrupt_free(JSRuntime *rt, void *state);

/* 请求中断当前正在运行的 JS 执行（跨线程安全：仅设置 atomic 标志）。 */
void qjs_interrupt_request(void *state);

/* 重置标志并设置 deadline 为 now + timeout_ms（<= 0 表示不设超时）。 */
void qjs_interrupt_reset(void *state, int64_t timeout_ms);

/* 返回 1 表示自上次 reset 以来 handler 已触发中断。 */
int qjs_interrupt_fired(void *state);

/* 单调时钟（毫秒，CLOCK_MONOTONIC），供宿主计算绝对 deadline。
   与 handler 内部判定使用同一时基，确保 deadline 语义一致。 */
int64_t qjs_now_monotonic_ms(void);

#endif // QUICKJS_INTERRUPT_H
