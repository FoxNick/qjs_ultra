package com.github.catvod.utils;

import android.content.Context;

import com.github.catvod.Init;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * 纯 Java 测试端 {@code Asset}——唯一需要"模拟"的 catvod 类（安卓端用 main.zip 真类）。
 *
 * <p>按上传包原版签名 {@code open(name)/read(name)} 提供：
 * <ol>
 *   <li><b>内存注册表</b> {@link #put}：测试注入的源（等价原 DiskSource 的 mem），优先命中；</li>
 *   <li><b>磁盘映射</b>：{@code assets://js/lib/http.js} → {@code -Dspider.adapt/assets/js/lib/http.js}；
 *       {@code assets://cat/xxx.js} / {@code drpy/xxx.js} → {@code -Dspider.adapt/tests/sources/...}；</li>
 *   <li><b>APK AssetManager</b>：若 Init.context() 已设置（安卓语义），走真 AssetManager。</li>
 * </ol>
 * 这样 Module.fetch 的 assets/lib 分支在纯 Java 端零改动即可取到源。
 */
public class Asset {

    private static final Map<String, String> REGISTRY = new ConcurrentHashMap<String, String>();

    /** 测试注入内存源（原名或 assets:// 前缀均可）。 */
    public static void put(String name, String content) {
        if (name == null || content == null) return;
        REGISTRY.put(name, content);
        String stripped = name.startsWith("assets://") ? name.substring("assets://".length()) : name;
        REGISTRY.put(stripped, content);
    }

    public static void clear() { REGISTRY.clear(); }

    public static InputStream open(String fileName) {
        if (fileName == null) return null;
        // 1) 内存注册表
        String mem = REGISTRY.get(fileName);
        if (mem == null && fileName.startsWith("assets://"))
            mem = REGISTRY.get(fileName.substring("assets://".length()));
        if (mem != null) return new ByteArrayInputStream(mem.getBytes(StandardCharsets.UTF_8));
        // 2) 磁盘映射（-Dspider.adapt 指向 spider_adapt 根目录）
        File disk = resolve(fileName);
        if (disk != null && disk.isFile()) {
            try { return new ByteArrayInputStream(Files.readAllBytes(disk.toPath())); }
            catch (Exception ignore) { return null; }
        }
        // 3) APK AssetManager（安卓语义）
        try {
            Context ctx = Init.context();
            if (ctx != null) return ctx.getAssets().open(fileName.replace("assets://", ""));
        } catch (Exception ignore) { /* 纯 Java 无 context */ }
        return null;
    }

    public static String read(String fileName) {
        InputStream is = open(fileName);
        if (is == null) return "";
        try {
            return new String(readAll(is), StandardCharsets.UTF_8);
        } catch (Exception e) {
            return "";
        }
    }

    /** assets://js/lib/x.js → base/assets/js/lib/x.js；cat/x.js / drpy/x.js → base/tests/sources/... */
    private static File resolve(String fileName) {
        String base = System.getProperty("spider.adapt");
        if (base == null || base.isEmpty()) return null;
        String rel = fileName.startsWith("assets://") ? fileName.substring("assets://".length()) : fileName;
        rel = normalize(rel);
        File root = new File(base);
        // 公共资产（js/...）
        if (rel.startsWith("js/")) {
            File f = new File(root, "assets/" + rel);
            if (f.isFile()) return f;
        }
        // 源（cat/ drpy/ 等）
        File src = new File(root, "tests/sources/" + rel);
        if (src.isFile()) return src;
        // assets 根直取
        File direct = new File(root, "assets/" + rel);
        if (direct.isFile()) return direct;
        return null;
    }

    private static String normalize(String p) {
        java.util.Deque<String> out = new java.util.ArrayDeque<String>();
        for (String s : p.split("/")) {
            if (s.isEmpty() || s.equals(".")) continue;
            if (s.equals("..")) { if (!out.isEmpty()) out.pollLast(); }
            else out.addLast(s);
        }
        return String.join("/", out);
    }

    private static byte[] readAll(InputStream is) throws java.io.IOException {
        try (java.io.ByteArrayOutputStream bos = new java.io.ByteArrayOutputStream()) {
            byte[] buf = new byte[16384];
            int n;
            while ((n = is.read(buf)) != -1) bos.write(buf, 0, n);
            return bos.toByteArray();
        } finally {
            is.close();
        }
    }
}
