package com.fongmi.android.tv.api.config;

import com.google.gson.Gson;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import java.io.ByteArrayInputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * 纯 Java 测试 stub：原版 app 层 VodConfig 是全局爬虫配置中心。
 *
 * <p>双端模式下它是「Nano 真实 server → JS proxy」的唯一行为桥接点：
 * 测试把引擎的 Spider 以 siteKey 注册进来，{@link #proxyLocal(Map)} 收到 Nano 转来的
 * proxy 请求后，调 {@code Spider.proxyAsync()} 走真实 JS proxy()，把返回的
 * {@code [code, ct, body, headers, buffer]} 转成 Nano 需要的 {@code Object[]{code, ct, InputStream, headers}}。
 *
 * <p>不伪造任何数据——body 全部来自真实 JS proxy 的返回。
 */
public class VodConfig {

    private static class Loader {
        static final VodConfig INSTANCE = new VodConfig();
    }

    public static VodConfig get() { return Loader.INSTANCE; }

    /** siteKey → 引擎 Spider（测试注册）。 */
    private final Map<String, com.whl.quickjs.spider.crawler.Spider> spiders = new ConcurrentHashMap<>();
    private volatile com.whl.quickjs.spider.crawler.Spider defaultSpider;

    public VodConfig register(String key, com.whl.quickjs.spider.crawler.Spider spider) {
        if (key != null && !key.isEmpty()) spiders.put(key, spider);
        return this;
    }

    public VodConfig setDefault(com.whl.quickjs.spider.crawler.Spider spider) {
        this.defaultSpider = spider;
        return this;
    }

    public void unregister(String key) { if (key != null) spiders.remove(key); }

    private com.whl.quickjs.spider.crawler.Spider resolve(Map<String, String> params) {
        String key = params == null ? null : params.get("siteKey");
        if (key != null && !key.isEmpty()) {
            com.whl.quickjs.spider.crawler.Spider s = spiders.get(key);
            if (s != null) return s;
        }
        return defaultSpider;
    }

    /**
     * 对齐原版 {@code VodConfig.proxyLocal(Map)}：catvod 源走 proxy2，其它走 proxy1；
     * 这里统一桥接到引擎 proxyAsync（它已按源类型正确分发 JS proxy 的入参形态）。
     */
    public Object[] proxyLocal(Map<String, String> params) throws Exception {
        com.whl.quickjs.spider.crawler.Spider spider = resolve(params);
        if (spider == null) return err("no spider registered for proxy");

        // 转成引擎需要的 Map<String,Object>：保留 Nano 透传的全部参数
        Map<String, Object> p = new java.util.LinkedHashMap<>();
        if (params != null) p.putAll(params);

        String json = spider.proxyAsync(p).get();
        if (json == null || json.isEmpty() || "[]".equals(json)) return err("proxy returned empty");
        return fromJsonArray(json);
    }

    /** node 解析：测试框架不跑 drpy node，返回明确错误而非伪造。 */
    public Map<String, Object> parseLocal(Map<String, String> params) {
        return null;
    }

    private static Object[] err(String msg) {
        byte[] b = msg.getBytes(StandardCharsets.UTF_8);
        return new Object[]{500, "text/plain; charset=utf-8", new ByteArrayInputStream(b), null};
    }

    /** 解析引擎返回的 [code, contentType, body, headers, buffer]。 */
    @SuppressWarnings("unchecked")
    static Object[] fromJsonArray(String json) {
        try {
            JsonArray arr = JsonParser.parseString(json).getAsJsonArray();
            int code = arr.size() > 0 && arr.get(0).isJsonPrimitive() ? arr.get(0).getAsInt() : 200;
            String ct = arr.size() > 1 && arr.get(1).isJsonPrimitive() ? arr.get(1).getAsString() : "application/octet-stream";
            JsonElement bodyEl = arr.size() > 2 ? arr.get(2) : null;
            Map<String, String> headers = null;
            if (arr.size() > 3 && arr.get(3).isJsonObject()) {
                java.util.LinkedHashMap<String, String> hm = new java.util.LinkedHashMap<>();
                for (Map.Entry<String, JsonElement> e : arr.get(3).getAsJsonObject().entrySet())
                    hm.put(e.getKey(), e.getValue().getAsString());
                headers = hm;
            }
            int buffer = arr.size() > 4 && arr.get(4).isJsonPrimitive() ? arr.get(4).getAsInt() : 0;

            InputStream stream = toStream(bodyEl, buffer);
            return new Object[]{code, ct, stream, headers};
        } catch (Exception e) {
            return err("proxy result parse error: " + e.getMessage());
        }
    }

    private static InputStream toStream(JsonElement el, int buffer) {
        if (el == null || el.isJsonNull()) return new ByteArrayInputStream(new byte[0]);
        // buffer=1 或二进制：JSArray of numbers → byte[]
        if (el.isJsonArray()) {
            java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
            for (JsonElement n : el.getAsJsonArray()) out.write((byte) n.getAsInt());
            return new ByteArrayInputStream(out.toByteArray());
        }
        String s = el.getAsString();
        if (buffer == 2 || s.contains("base64,")) {
            String b64 = s.contains("base64,") ? s.substring(s.indexOf("base64,") + 7) : s;
            try { return new ByteArrayInputStream(Base64.getDecoder().decode(b64)); }
            catch (Exception ignore) { /* fall through to plain */ }
        }
        return new ByteArrayInputStream(s.getBytes(StandardCharsets.UTF_8));
    }
}
