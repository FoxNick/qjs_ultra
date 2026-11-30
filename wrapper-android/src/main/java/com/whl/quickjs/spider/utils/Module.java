package com.whl.quickjs.spider.utils;

import android.text.TextUtils;
import android.util.Base64;
import android.util.LruCache;

import com.github.catvod.net.OkHttp;
import com.github.catvod.utils.Asset;
import com.github.catvod.utils.Prefers;

/**
 * 上传包 {@code com.fongmi.quickjs.utils.Module} 的<b>原版</b>实现（逐字对齐调用链）：
 * 单例 + LruCache(MAX_SIZE=300) + {@code fetch(name)} 按前缀分派
 * {@code OkHttp.string} / {@code Asset.read} / {@code Prefers.getBoolean("wsd")}。
 *
 * <p>双端适配仅靠 classpath：安卓端这几个类来自 main.zip 的 {@code com.github.catvod.*}
 * 真实现；纯 Java 端是同名 stub（Asset.read 把 assets:// 映射到磁盘 -Dspider.adapt 目录）。
 * 业务代码零改动、零自造抽象。
 */
public class Module {

    private final LruCache<String, String> cache;
    private static final int MAX_SIZE = 300;

    private static class Loader {
        static volatile Module INSTANCE = new Module();
    }

    public static Module get() {
        return Loader.INSTANCE;
    }

    public Module() {
        this.cache = new LruCache<>(MAX_SIZE);
    }

    public String fetch(String name) {
        if (name == null) return null;
        String content = null;
        if (!Prefers.getBoolean("wsd", false)) content = cache.get(name);
        if (!TextUtils.isEmpty(content)) return content;
        if (name.startsWith("http")) cache.put(name, content = OkHttp.string(name));
        else if (name.startsWith("assets")) cache.put(name, content = Asset.read(name));
        else if (name.startsWith("lib/")) cache.put(name, content = Asset.read("js/" + name));
        return content;
    }

    /** 清空缓存（供源变更时调用）。 */
    public synchronized void clear() {
        cache.evictAll();
    }

    /** 当前缓存条目数（供测试验证 LRU 命中语义）。 */
    public int cacheSize() { return cache.cacheSize(); }
}
