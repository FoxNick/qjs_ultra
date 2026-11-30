/*
 * JSObject.java - JS 普通对象句柄。
 *
 * 持有同一个 JS Object 引用，可反复 get/set/delete 属性，无需来回拷值。
 * 由 QuickJSIsolate.evaluateRef/newObjectRef 或 JSRef.get 返回。
 * 铁律：用完 close()（try-with-resources），close 后操作抛异常不崩溃。
 */
package com.whl.quickjs.wrapper;

/** JS 普通对象句柄：对象属性的增删改查。 */
public final class JSObject extends JSRef {

    JSObject(QuickJSIsolate owner, long contextHandle, long refHandle) {
        super(owner, contextHandle, refHandle);
    }

    /**
     * 读取属性并断言目标为 JSObject。若属性不是对象则抛异常。
     * 用于链式访问 {@code obj.getObject("child").set("k", v)}。
     */
    public JSObject getObject(String name) {
        JSRef r = get(name);
        if (r.typeOf() != TYPE_OBJECT) {
            r.close();
            throw new QuickJSException("Property is not an object: " + name);
        }
        return (JSObject) r;
    }

    /** 读取数组属性并断言目标为 JSArray。 */
    public JSArray getArray(String name) {
        JSRef r = get(name);
        if (r.typeOf() != TYPE_ARRAY) {
            r.close();
            throw new QuickJSException("Property is not an array: " + name);
        }
        return (JSArray) r;
    }

    /**
     * 读取函数属性并以「对象自身为 this」调用。
     * 语义等价 JS 的 {@code obj.method(args)}。
     */
    public JSRef invoke(String methodName, Object... args) {
        ensureOpen();
        JSRef fn = get(methodName);
        try {
            if (fn.typeOf() != TYPE_FUNCTION) {
                throw new QuickJSException("Property is not a function: " + methodName);
            }
            /* 以对象自身为 this 调用（JS obj.method(args) 语义） */
            long h = owner.refCall(fn.refHandle, refHandle, args);
            if (h == 0) throw new QuickJSException("JS method call failed: " + methodName);
            return owner.wrapRef(contextHandle, h);
        } finally {
            fn.close(); /* 函数句柄是临时的，调用后立即释放；返回结果句柄独立持有 */
        }
    }
}
