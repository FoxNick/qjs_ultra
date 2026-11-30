package com.fongmi.javetds;

import com.google.gson.Gson;

/** 纯 Java stub：原版 V8 值转 JSON，这里用 Gson 等价实现。 */
public class V8ValueConverter {
    public static String stringify(Object value) {
        if (value instanceof String) return (String) value;
        return new Gson().toJson(value);
    }
}
