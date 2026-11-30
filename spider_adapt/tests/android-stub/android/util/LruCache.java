package android.util;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Android {@code android.util.LruCache} 的纯 Java 等价实现（供上传包原版 Module 直接编译）。
 * 语义与 AOSP 一致：固定 maxSize，get 更新访问顺序，put 超限时淘汰最久未访问项。
 */
public class LruCache<K, V> {

    private final LinkedHashMap<K, V> map;
    private final int maxSize;
    private int size = 0;
    private int hitCount = 0;
    private int missCount = 0;
    private int putCount = 0;
    private int evictionCount = 0;

    public LruCache(int maxSize) {
        if (maxSize <= 0) throw new IllegalArgumentException("maxSize <= 0");
        this.maxSize = maxSize;
        this.map = new LinkedHashMap<K, V>(0, 0.75f, true);
    }

    public final V get(K key) {
        if (key == null) throw new NullPointerException("key == null");
        V value;
        synchronized (this) {
            value = map.get(key);
            if (value != null) { hitCount++; return value; }
            missCount++;
        }
        return null;
    }

    public final V put(K key, V value) {
        if (key == null || value == null) throw new NullPointerException("key == null || value == null");
        V previous;
        synchronized (this) {
            putCount++;
            size += 1;
            previous = map.put(key, value);
            if (previous != null) size -= 1;
            trimToSize(maxSize);
        }
        return previous;
    }

    public final int size() {
        synchronized (this) { return size; }
    }

    public final int maxSize() { return maxSize; }

    public final void evictAll() { trimToSize(-1); }

    public final void resize(int maxSize) {
        if (maxSize <= 0) throw new IllegalArgumentException("maxSize <= 0");
        synchronized (this) { trimToSize(maxSize); }
    }

    private void trimToSize(int maxSize) {
        while (true) {
            K key;
            V value;
            synchronized (this) {
                if (size < 0 || (map.isEmpty() && size != 0))
                    throw new IllegalStateException(getClass().getName() + ".sizeOf() is inconsistent");
                if (size <= maxSize) break;
                Map.Entry<K, V> eldest = map.entrySet().iterator().next();
                key = eldest.getKey();
                value = eldest.getValue();
                map.remove(key);
                size -= 1;
                evictionCount++;
            }
            // 原版 entryRemoved(key, value, null, true)；此处无子类覆写需要回调。
        }
    }

    public final int hitCount() { synchronized (this) { return hitCount; } }
    public final int missCount() { synchronized (this) { return missCount; } }
    public final int putCount() { synchronized (this) { return putCount; } }
    public final int evictionCount() { synchronized (this) { return evictionCount; } }
    public final int cacheSize() { synchronized (this) { return map.size(); } }
}
