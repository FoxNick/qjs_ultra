/*
 * JSArray.java - JS 数组句柄。
 *
 * 持有同一个 JS Array 引用，可反复按下标读写 length。继承 JSRef 的
 * get(String)/set(String,Object)（数组也可有命名属性）。
 * 铁律：用完 close()；close 后操作抛异常不崩溃。
 */
package com.whl.quickjs.wrapper;

/** JS 数组句柄：按下标读写 + length。 */
public final class JSArray extends JSRef {

    JSArray(QuickJSIsolate owner, long contextHandle, long refHandle) {
        super(owner, contextHandle, refHandle);
    }

    /** 读取下标元素并包装为子句柄。 */
    public JSRef get(int index) {
        return getElement(index);
    }

    /** 写入下标元素。 */
    public void set(int index, Object value) {
        setElement(index, value);
    }

    /** 数组长度（等价 JS array.length）。 */
    @Override
    public int length() {
        return super.length();
    }
}
