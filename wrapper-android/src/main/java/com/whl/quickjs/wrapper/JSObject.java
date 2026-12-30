package com.whl.quickjs.wrapper;

import org.json.JSONObject;

import java.util.ArrayList;
import java.util.HashMap;

public interface JSObject {

    void setStackTrace(Throwable trace);
    Throwable getStackTrace();
    void setObject(String name, Object o);
    void set(String name, String value);
    void set(String name, int value);
    void set(String name, long value);
    void set(String name, JSObject value);
    void set(String name, boolean value);
    void set(String name, double value);
    void set(String name, byte[] value);
    void set(String name, JSCallFunction value);

    long getPointer();
    QuickJSContext getContext();
	Object get(String name);
    String getString(String name);
    Integer getInteger(String name);
    Boolean getBoolean(String name);
    Double getDouble(String name);
    Long getLong(String name);
    byte[] getBytes(String name);
    JSObject getJSObject(String name);
    JSFunction getJSFunction(String name);
    JSArray getJSArray(String name);

    JSArray getNames();
    String stringify();
    boolean isAlive();
    void release();
    void hold();
    int getRefCount();
    boolean isRefCountZero();
    /**
     * 引用计数减一，目前仅将对象返回到 JavaScript 中的场景中使用。
     */
    boolean getHas(String name);
    void decrementRefCount();
	String toJsonString();
	JSONObject toJsonObject();
	JSONObject toJsonObject(boolean isNative);
	void bind(final Object callbackReceiver) throws QuickJSException;

    HashMap<String, Object> toMap();

    ArrayList<Object> toArray();

    HashMap<String, Object> toMap(MapFilter filter);
    ArrayList<Object> toArray(MapFilter filter);
    HashMap<String, Object> toMap(MapFilter filter, Object extra);
    ArrayList<Object> toArray(MapFilter filter, Object extra);
}
