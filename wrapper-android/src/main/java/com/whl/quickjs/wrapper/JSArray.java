package com.whl.quickjs.wrapper;

import org.json.JSONArray;

public interface JSArray extends JSObject {
    int length();
    Object get(int index);
    void set(Object value, int index);
    JSArray push(Object value);
    String toJsonString();
    JSONArray toJsonArray();
}
