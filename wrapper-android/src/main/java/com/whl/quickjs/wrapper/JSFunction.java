/*
 * JSFunction.java - JS 函数句柄。
 *
 * 持有同一个 JS Function 引用，可反复调用（每次调用返回独立结果句柄）。
 * 由 QuickJSIsolate.evaluateRef（结果为函数）或 JSRef.get（函数属性）返回。
 * 铁律：用完 close()；函数句柄与结果句柄需分别 close。
 */
package com.whl.quickjs.wrapper;

/** JS 函数句柄：可重复调用。 */
public final class JSFunction extends JSRef {

    JSFunction(QuickJSIsolate owner, long contextHandle, long refHandle) {
        super(owner, contextHandle, refHandle);
    }

    /** 调用函数，返回结果句柄（默认 this=undefined）。 */
    @Override
    public JSRef call(Object... args) {
        return super.call(args);
    }
}
