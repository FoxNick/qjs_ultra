package com.whl.quickjs.binding;
import androidx.annotation.Keep;

import com.whl.quickjs.wrapper.Function;

import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/** 上传包 Local 的适配版：内存 Map 存储（纯 Java），同名 @Function 注入父 context。 */
public class Local {
    private final Map<String, String> store = new ConcurrentHashMap<>();

    private String key(String rule, String key) {
        return "cache_" + (rule == null || rule.isEmpty() ? "" : rule + "_") + key;
    }

    @Keep @Function
    public String get(String rule, String key) { return store.get(key(rule, key)); }

    @Keep @Function
    public void set(String rule, String key, String value) {
        if (value == null) store.remove(key(rule, key));
        else store.put(key(rule, key), value);
    }

    @Keep @Function
    public void delete(String rule, String key) { store.remove(key(rule, key)); }
}
