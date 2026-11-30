/*
 * JSRef.java - JSValue 句柄的 Java 基类。
 *
 * 值转换模型（evaluate/getProperty）每次把 JS 值拷成 Java 值；句柄模型让 Java
 * 长期持有同一个 JSValue 引用，对同一 JS 对象反复读写调用。native 侧用
 * JS_DupValue 持有、close() 时 JS_FreeValue（幂等），isolate 析构兜底清空全部句柄。
 *
 * 铁律：
 *   1. JSRef 是稀缺资源，必须 close()（推荐 try-with-resources），否则 native 引用长驻；
 *   2. 句柄归属创建时的 context，禁止跨 context 使用（native 侧校验）；
 *   3. close() 幂等；close 后任何操作抛 QuickJSException，不崩溃；
 *   4. 不持有 isolate 的强引用环（isolate 不反向持有 JSRef）。
 */
package com.whl.quickjs.wrapper;

import java.util.concurrent.atomic.AtomicBoolean;

/** JSValue 句柄基类：所有 JSObject/JSArray/JSFunction/JSPromise 的父类型。 */
public class JSRef implements AutoCloseable {

    /* 类型码：与 native QuickJSIsolate::refTypeOf 一致，勿改数值。 */
    public static final int TYPE_UNDEFINED = 0;
    public static final int TYPE_NULL      = 1;
    public static final int TYPE_BOOLEAN   = 2;
    public static final int TYPE_NUMBER    = 3;
    public static final int TYPE_STRING    = 4;
    public static final int TYPE_OBJECT    = 5;
    public static final int TYPE_ARRAY     = 6;
    public static final int TYPE_FUNCTION  = 7;
    public static final int TYPE_PROMISE   = 8;
    public static final int TYPE_OTHER     = 9;

    /** 持有 isolate（强引用，生命周期短；close 后释放句柄）。 */
    protected final QuickJSIsolate owner;
    /** 句柄归属的 context（创建时确定，禁止跨 context 使用）。 */
    protected final long contextHandle;
    /** native 引用表句柄（0=已释放）。 */
    protected final long refHandle;
    /** close 幂等标志。 */
    private final AtomicBoolean closed = new AtomicBoolean(false);

    /** 供子类与工厂使用的构造。 */
    JSRef(QuickJSIsolate owner, long contextHandle, long refHandle) {
        if (owner == null || refHandle == 0) {
            throw new QuickJSException("Invalid JS ref handle");
        }
        this.owner = owner;
        this.contextHandle = contextHandle;
        this.refHandle = refHandle;
    }

    /**
     * 复制一份独立句柄（同一 JS 值，独立引用计数）。
     * 用于需要跨回调/跨线程长期保留同一 JS 值的场景（如注入的 setTimeout 回调）：
     * 注入回调返回后 native 会兜底释放传入句柄，dup 出的副本由调用方负责 close。
     * 新副本与源句柄归属同一 context，类型一致；close 互不影响。
     */
    public final JSRef dup() {
        ensureOpen();
        long h = owner.refDup(refHandle);
        if (h == 0) throw new QuickJSException("Failed to dup JS ref");
        return owner.wrapRef(contextHandle, h);
    }

    /** native 句柄值（调试/断言用）。 */
    public final long handle() { return refHandle; }

    /** 句柄归属的 context 句柄。 */
    public final long context() { return contextHandle; }

    /** 是否已关闭。 */
    public final boolean isClosed() { return closed.get(); }

    /**
     * JS 值的类型码（{@link #TYPE_OBJECT} 等）。
     * 返回类型码而非 Java Class，便于调用方按需分派且无额外对象分配。
     */
    public final int typeOf() {
        ensureOpen();
        return owner.refTypeOf(refHandle);
    }

    /**
     * 把句柄导出为等价 Java 值（数据直通）：Object→HashMap、Array→Object[]、
     * TypedArray/ArrayBuffer→byte[]、基础类型→包装类。导出不改变句柄持有。
     */
    public final Object toJava() {
        ensureOpen();
        return owner.refToJava(refHandle);
    }

    /**
     * 读取对象属性并包装为子句柄。属性可能是 primitive，此时返回通用 JSRef
     * （用 toJava() 取值）。只对 object/array/function/promise 访问子类型方法。
     */
    public JSRef get(String name) {
        ensureOpen();
        if (name == null) throw new NullPointerException("name");
        long h = owner.refGetProp(refHandle, name);
        if (h == 0) throw new QuickJSException("Failed to get property: " + name);
        return owner.wrapRef(contextHandle, h);
    }

    /** 写入对象属性（Java 值数据直通）。 */
    public void set(String name, Object value) {
        ensureOpen();
        if (name == null) throw new NullPointerException("name");
        owner.refSetProp(refHandle, name, value);
    }

    /** 删除对象属性，返回是否删除成功。 */
    public boolean delete(String name) {
        ensureOpen();
        if (name == null) throw new NullPointerException("name");
        return owner.refDeleteProp(refHandle, name);
    }

    /* ---- 类型化转型：断言本句柄是目标子类型，否则抛异常（便于链式调用） ---- */

    /** 断言为 JSObject 并返回（本对象不是新句柄，调用方仍持有同一引用）。 */
    public JSObject asObject() {
        if (typeOf() != TYPE_OBJECT) throw new QuickJSException("JS ref is not an object");
        return (JSObject) this;
    }

    /** 断言为 JSArray。 */
    public JSArray asArray() {
        if (typeOf() != TYPE_ARRAY) throw new QuickJSException("JS ref is not an array");
        return (JSArray) this;
    }

    /** 断言为 JSFunction。 */
    public JSFunction asFunction() {
        if (typeOf() != TYPE_FUNCTION) throw new QuickJSException("JS ref is not a function");
        return (JSFunction) this;
    }

    /** 断言为 JSPromise。 */
    public JSPromise asPromise() {
        if (typeOf() != TYPE_PROMISE) throw new QuickJSException("JS ref is not a promise");
        return (JSPromise) this;
    }

    /** 读取数组/类数组元素并包装为子句柄。 */
    public JSRef getElement(int index) {
        ensureOpen();
        long h = owner.refGetElem(refHandle, index);
        if (h == 0) throw new QuickJSException("Failed to get element at " + index);
        return owner.wrapRef(contextHandle, h);
    }

    /** 写入数组/类数组元素。 */
    public void setElement(int index, Object value) {
        ensureOpen();
        owner.refSetElem(refHandle, index, value);
    }

    /** 读取 length 属性（数组/字符串/类数组）。 */
    public int length() {
        ensureOpen();
        return owner.refLength(refHandle);
    }

    /**
     * 若句柄是函数则调用并返回结果句柄；否则抛 QuickJSException。
     * 参数逐项数据直传（Map/List/byte[]/基础类型）。
     */
    public JSRef call(Object... args) {
        ensureOpen();
        if (typeOf() != TYPE_FUNCTION) throw new QuickJSException("JS ref is not a function");
        long h = owner.refCall(refHandle, 0L, args);
        if (h == 0) throw new QuickJSException("JS function call failed");
        return owner.wrapRef(contextHandle, h);
    }

    /** 确保句柄未关闭（close 后所有操作快速失败，不触碰 native）。 */
    protected final void ensureOpen() {
        if (closed.get()) throw new QuickJSException("JS ref has been closed");
    }

    /**
     * 释放句柄（幂等）。调用后本对象不可用；native 侧 JS_FreeValue 且从表移除。
     * isolate 已关闭时 native 已兜底清空，此处安全忽略。
     */
    @Override
    public void close() {
        if (closed.compareAndSet(false, true)) {
            owner.refRelease(refHandle);
        }
    }
}
