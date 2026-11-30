package com.whl.quickjs.binding;

import com.github.catvod.net.OkHttp;
import com.github.catvod.utils.Json;

import java.nio.charset.Charset;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;

import okhttp3.Call;
import okhttp3.Callback;
import okhttp3.FormBody;
import okhttp3.Headers;
import okhttp3.MediaType;
import okhttp3.MultipartBody;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;

/**
 * HTTP 请求/响应工具——按上传包 {@code com.fongmi.quickjs.utils.Connect} 的<b>原版结构</b>：
 * 发包直接走 {@code OkHttp.client(redirect, timeout).newCall(...).execute/enqueue}（安卓端即
 * main.zip 的 {@code com.github.catvod.net.OkHttp}，纯 Java 端是同名 stub，classpath 切换、
 * 零自造后端），请求参数归一化（getMethod/getPostType/getCharset/isRedirect...）与响应转换
 * （success/error，buffer 0/1/2）逐条对齐原版 Req.getXxx()/Connect.success 语义。
 *
 * <p>数据层按引擎架构保持 Map 直通（native javaObjectToJSValue 统一转换），
 * 但发包链路与请求体构造（{@link #getPostBody}）与原版一致；另保留原版没有的二进制 POST
 * （{@link #binaryBody}）供 app 对接（铁律 K）。
 */
public final class Connect {

    /* 响应结构字段：与原版 Connect.success 写入 JSObject 的 key 一致，另补数据直通别名。 */
    public static final String CODE = "code";
    public static final String HEADERS = "headers";
    public static final String CONTENT = "content";

    private Connect() {}

    /* ============ 原版 Req.getXxx() 默认值语义（请求参数归一化） ============ */

    public static String getMethod(Map<String, Object> o) {
        String m = str(o == null ? null : o.get("method"));
        return m == null || m.isEmpty() ? "get" : m;
    }

    /**
     * 标准 HTTP 方法归一化：大小写不敏感，别名对齐常见写法。
     * <ul>
     *   <li>{@code header} → {@code HEAD}（原版 getRequest 的别名）；</li>
     *   <li>{@code del}/{@code remove} → {@code DELETE}；</li>
     *   <li>其余统一大写（GET/POST/PUT/DELETE/PATCH/HEAD/OPTIONS/TRACE/CONNECT 及自定义方法）。</li>
     * </ul>
     * 未知/空值回落 {@code GET}（与原版未指定即 get 的语义一致）。
     */
    public static String normalizeMethod(String method) {
        String m = method == null ? "" : method.trim();
        if (m.isEmpty()) return "GET";
        if ("header".equalsIgnoreCase(m)) return "HEAD";
        if ("del".equalsIgnoreCase(m) || "remove".equalsIgnoreCase(m)) return "DELETE";
        return m.toUpperCase(java.util.Locale.ROOT);
    }

    /** 哪些标准方法在 OkHttp 里必须无请求体（传 body 会抛 IllegalArgumentException）。 */
    private static boolean isNoBodyMethod(String normalized) {
        return "GET".equals(normalized) || "HEAD".equals(normalized);
    }

    public static String getPostType(Map<String, Object> o) {
        String p = str(o == null ? null : o.get("postType"));
        return p == null || p.isEmpty() ? "json" : p;
    }

    public static int getTimeout(Map<String, Object> o) {
        Integer t = integer(o == null ? null : o.get("timeout"));
        return t == null || t <= 0 ? 10000 : t;
    }

    public static boolean isRedirect(Map<String, Object> o) {
        Integer r = integer(o == null ? null : o.get("redirect"));
        return r == null || r == 1;
    }

    public static int getBuffer(Map<String, Object> o) {
        Integer b = integer(o == null ? null : o.get("buffer"));
        return b == null ? 0 : b;
    }

    public static boolean isRejectCoding(Map<String, Object> o) {
        Object v = o == null ? null : o.get("rejectCoding");
        return Boolean.TRUE.equals(v) || (v instanceof Number && ((Number) v).intValue() == 1);
    }

    /** 对齐原版 Req.getCharset()：优先 header 的 Content-Type charset，默认 UTF-8。 */
    public static String getCharset(Map<String, Object> o) {
        Map<String, String> h = headers(o);
        for (String key : new String[]{"Content-Type", "content-type"}) {
            String ct = h.get(key);
            if (ct != null) {
                for (String part : ct.split(";")) {
                    String s = part.trim();
                    if (s.toLowerCase().startsWith("charset=")) {
                        String cs = s.substring("charset=".length()).trim();
                        if (!cs.isEmpty()) return cs;
                    }
                }
            }
        }
        return "UTF-8";
    }

    /** 归一化请求头为 Map<String,String>。 */
    @SuppressWarnings("unchecked")
    public static Map<String, String> headers(Map<String, Object> o) {
        Map<String, String> out = new LinkedHashMap<String, String>();
        Object h = o == null ? null : o.get("headers");
        if (h instanceof Map) {
            for (Map.Entry<?, ?> e : ((Map<?, ?>) h).entrySet())
                out.put(String.valueOf(e.getKey()), e.getValue() == null ? "" : String.valueOf(e.getValue()));
        }
        return out;
    }

    /* ============ 原版 Connect.to / getRequest / getPostBody（发包链） ============ */

    /**
     * 原版 {@code Connect.to(url, req)}：走 {@code OkHttp.client(redirect, timeout).newCall()}，
     * 返回 {@link Call} 由调用方 execute（同步）或 enqueue（异步）。
     */
    public static Call to(String url, Map<String, Object> options) {
        Map<String, Object> o = options == null ? Collections.<String, Object>emptyMap() : options;
        OkHttpClient client = OkHttp.client(isRedirect(o), getTimeout(o));
        return client.newCall(getRequest(url, o, Headers.of(headers(o))));
    }

    /** 原版 req 同步语义：to(url, req).execute() → success。 */
    public static Map<String, Object> request(String url, Map<String, Object> options) {
        Response res = null;
        try {
            res = to(url, options).execute();
            return success(options, res);
        } catch (Throwable t) {
            return error(t.getMessage());
        } finally {
            if (res != null) res.close();
        }
    }

    /** 原版 req 异步语义：to(url, req).enqueue(cb) → success，绝不抛穿。 */
    public static CompletableFuture<Map<String, Object>> requestAsync(String url, Map<String, Object> options) {
        final CompletableFuture<Map<String, Object>> out = new CompletableFuture<Map<String, Object>>();
        try {
            to(url, options).enqueue(new Callback() {
                @Override public void onFailure(Call call, java.io.IOException e) {
                    out.complete(error(e == null ? "" : e.getMessage()));
                }
                @Override public void onResponse(Call call, Response resp) {
                    try { out.complete(success(options, resp)); }
                    catch (Throwable t) { out.complete(error(String.valueOf(t.getMessage()))); }
                    finally { resp.close(); }
                }
            });
        } catch (Throwable t) {
            out.complete(error(String.valueOf(t.getMessage())));
        }
        return out;
    }

    /**
     * getRequest：按标准 HTTP 方法真实发包（大小写不敏感 + 别名归一化）。
     *
     * <p>原版只分派 get/post/header，其余方法（PUT/DELETE/PATCH/OPTIONS 等）会降级成 GET，
     * 导致真源的 RESTful 请求静默变成 GET。这里改为：GET/HEAD 无 body，其余方法一律用
     * {@link Request.Builder#method(String, RequestBody)} 按归一化后的真实方法名发包，
     * body 仍走原版 {@link #getPostBody} 语义。未指定 method 仍是 GET（原版语义不变）。
     */
    private static Request getRequest(String url, Map<String, Object> o, Headers headers) {
        Request.Builder b = new Request.Builder().url(url).headers(headers);
        String method = normalizeMethod(getMethod(o));
        if (isNoBodyMethod(method))
            return b.method(method, null).build();
        return b.method(method, getPostBody(o, headers.get("Content-Type"))).build();
    }

    /** 原版 getPostBody：contentType / postType / data 分派，另保留二进制 POST。 */
    private static RequestBody getPostBody(Map<String, Object> o, String contentType) {
        byte[] bin = binaryBody(o);
        if (bin != null) return RequestBody.create(bin, contentType == null ? null : MediaType.get(contentType));
        Object data = o.get("data");
        Object body = o.get("body");
        // 原版 Req.getBody()：body 为空时以 data 作为负载（JSON 序列化为文本，供 form/json 分派）。
        String bodyStr = body == null ? "" : bodyText(body);
        if (bodyStr.isEmpty() && data != null)
            bodyStr = data instanceof Map ? new com.google.gson.Gson().toJson(data) : bodyText(data);
        if (data == null && contentType != null && !bodyStr.isEmpty())
            return RequestBody.create(bodyStr, MediaType.get(contentType));
        boolean form = "form".equalsIgnoreCase(getPostType(o))
                || (contentType != null && contentType.toLowerCase().contains("form-urlencoded")
                    && !isRejectCoding(o) && !"json".equals(getPostType(o)));
        if (form) {
            if (data instanceof Map) return getFormBody("", data);
            return getFormBody(bodyStr, null);
        }
        if (!bodyStr.isEmpty()) {
            if (contentType != null) {
                if (contentType.contains("form-data")) return getFormDataBody(bodyStr);
                return RequestBody.create(bodyStr, MediaType.get(contentType));
            }
            return RequestBody.create(bodyStr, MediaType.get("application/json; charset=utf-8"));
        }
        return RequestBody.create("", null);
    }

    private static RequestBody getFormBody(String bodyStr, Object data) {
        Map<String, String> params = parseForm(bodyStr);
        if (params.isEmpty() && data instanceof Map) {
            for (Map.Entry<?, ?> e : ((Map<?, ?>) data).entrySet())
                params.put(String.valueOf(e.getKey()), e.getValue() == null ? "" : String.valueOf(e.getValue()));
        }
        FormBody.Builder builder = new FormBody.Builder();
        for (Map.Entry<String, String> e : params.entrySet()) builder.add(e.getKey(), e.getValue());
        return builder.build();
    }

    private static RequestBody getFormDataBody(String bodyStr) {
        String boundary = "----OkHttpFormBoundary" + new SecureRandom().nextInt(42949) + "" + new SecureRandom().nextInt(67296);
        MultipartBody.Builder builder = new MultipartBody.Builder(boundary).setType(MultipartBody.FORM);
        for (Map.Entry<String, String> e : parseForm(bodyStr).entrySet())
            builder.addFormDataPart(e.getKey(), e.getValue());
        return builder.build();
    }

    /** 表单解析：JSON 对象走 Json.toMap，否则按 query 串 k=v&k2=v2。 */
    private static Map<String, String> parseForm(String s) {
        Map<String, String> out = new LinkedHashMap<String, String>();
        if (s == null || s.trim().isEmpty()) return out;
        String t = s.trim();
        if (t.startsWith("{")) {
            try {
                Map<String, String> m = Json.toMap(t);
                if (m != null) out.putAll(m);
                return out;
            } catch (Throwable ignore) { /* 落到 query 解析 */ }
        }
        for (String pair : t.split("&")) {
            int i = pair.indexOf('=');
            if (i < 0) { if (!pair.isEmpty()) out.put(pair, ""); }
            else {
                try {
                    out.put(java.net.URLDecoder.decode(pair.substring(0, i), "UTF-8"),
                            java.net.URLDecoder.decode(pair.substring(i + 1), "UTF-8"));
                } catch (Throwable ignore) { out.put(pair.substring(0, i), pair.substring(i + 1)); }
            }
        }
        return out;
    }

    /* ============ 原版 Connect.success / error（响应转换） ============ */

    /** 从真实 Response 提取 code/头/字节，交给 {@link #success} 按 buffer 语义生成结果 Map。 */
    private static Map<String, Object> success(Map<String, Object> options, Response res) {
        Map<String, String> respHeaders = new LinkedHashMap<String, String>();
        for (Map.Entry<String, List<String>> e : res.headers().toMultimap().entrySet()) {
            List<String> v = e.getValue();
            respHeaders.put(e.getKey(), v.size() == 1 ? v.get(0) : String.join(";", v));
        }
        // 原版 req.getCharset() 从请求头读；真源常依赖响应 Content-Type 的 charset，
        // 这里把响应 Content-Type 合并进 options.headers 供 getCharset 读取（等价 OkHttp3Provider）。
        Map<String, Object> eff = options == null ? new LinkedHashMap<String, Object>() : new LinkedHashMap<String, Object>(options);
        Map<String, String> reqHeaders = new LinkedHashMap<String, String>(headers(options));
        for (Map.Entry<String, String> e : respHeaders.entrySet()) {
            if ("Content-Type".equalsIgnoreCase(e.getKey()) && !reqHeaders.containsKey("Content-Type")
                    && !reqHeaders.containsKey("content-type")) reqHeaders.put("Content-Type", e.getValue());
        }
        eff.put("headers", reqHeaders);
        byte[] bytes;
        try { bytes = res.body() == null ? new byte[0] : res.body().bytes(); }
        catch (Throwable t) { bytes = new byte[0]; }
        return success(eff, res.code(), respHeaders, bytes);
    }

    /**
     * 原版 {@code Connect.success(req, res)} 的适配版：把响应数据（状态码 / 头 / 字节）转成结果 Map。
     * content 形态对齐原版 buffer：0=字符串(按 charset 解码并 trim)、1=字节数组(0-255)、2=base64。
     */
    public static Map<String, Object> success(Map<String, Object> options, int code,
                                              Map<String, String> respHeaders, byte[] body) {
        Map<String, Object> obj = new LinkedHashMap<String, Object>();
        Map<String, Object> jsHeader = new LinkedHashMap<String, Object>();
        if (respHeaders != null) {
            for (Map.Entry<String, String> e : respHeaders.entrySet())
                jsHeader.put(e.getKey(), e.getValue());
        }
        obj.put(CODE, code);
        obj.put("status", code);
        obj.put("ok", code >= 200 && code < 300);
        obj.put(HEADERS, jsHeader);

        byte[] bytes = body == null ? new byte[0] : body;
        int buffer = getBuffer(options);
        if (buffer == 1) {
            List<Integer> arr = new ArrayList<Integer>(bytes.length);
            for (byte b : bytes) arr.add((int) b & 0xFF);
            obj.put(CONTENT, arr);
            obj.put("text", "");
        } else if (buffer == 2) {
            String b64 = android.util.Base64.encodeToString(bytes, android.util.Base64.NO_WRAP);
            obj.put(CONTENT, b64);
            obj.put("text", b64);
        } else {
            String text;
            try {
                Charset cs = Charset.forName(getCharset(options));
                text = new String(bytes, cs).trim();
            } catch (Throwable t) {
                text = new String(bytes, java.nio.charset.StandardCharsets.UTF_8).trim();
            }
            obj.put(CONTENT, text);
            obj.put("text", text);
        }
        return obj;
    }

    /** 原版 {@code Connect.error(ctx)} 的适配版：同构空响应，真源读 status/text/ok 不为 undefined。 */
    public static Map<String, Object> error(String msg) {
        Map<String, Object> obj = new LinkedHashMap<String, Object>();
        obj.put(CODE, "");
        obj.put("status", "");
        obj.put("ok", false);
        obj.put(HEADERS, Collections.emptyMap());
        obj.put(CONTENT, "");
        obj.put("text", "");
        if (msg != null && !msg.isEmpty()) obj.put("error", msg);
        return obj;
    }

    /* ============ 请求体归一化（数据工具，测试直接用） ============ */

    /**
     * 对齐原版 getPostBody：按 contentType / postType 决定 body 文本与表单标记。
     * 二进制 body 原样保留（绝不 String.valueOf），发送端用 {@link #binaryBody} 取字节构造 RequestBody。
     */
    public static Map<String, Object> normalizePostBody(Map<String, Object> options) {
        if (options == null) return options;
        if (binaryBody(options) != null) return new LinkedHashMap<String, Object>(options);
        String contentType = str(headers(options).get("Content-Type"));
        if (contentType == null) contentType = str(headers(options).get("content-type"));
        Object body = options.get("body");
        Object data = options.get("data");
        String effective = body == null ? "" : String.valueOf(body);
        if (effective.isEmpty() && data != null) {
            effective = data instanceof Map
                    ? new com.google.gson.Gson().toJson(data)
                    : String.valueOf(data);
        }
        String postType = getPostType(options);
        boolean form = "form".equalsIgnoreCase(postType)
                || (contentType != null && contentType.toLowerCase().contains("form-urlencoded")
                    && !isRejectCoding(options) && !"json".equals(postType));
        if (form && data instanceof Map) {
            StringBuilder sb = new StringBuilder();
            for (Map.Entry<?, ?> e : ((Map<?, ?>) data).entrySet()) {
                if (sb.length() > 0) sb.append('&');
                sb.append(e.getKey()).append('=').append(e.getValue());
            }
            effective = sb.toString();
        }
        Map<String, Object> out = new LinkedHashMap<String, Object>(options);
        out.put("body", effective);
        return out;
    }

    /* ============ 二进制 POST：body 字节归一化（app 对接用） ============ */

    /**
     * 取二进制请求体字节：options.body 为 {@code byte[]} / {@code List<Integer>} /
     * 原始字节数组时返回字节数组（原版同步框架无此项，为对接 app 的二进制上传新增）。
     */
    public static byte[] binaryBody(Map<String, Object> options) {
        Object body = options == null ? null : options.get("body");
        if (body == null) return null;
        if (body instanceof byte[]) return (byte[]) body;
        if (body instanceof List) {
            List<?> list = (List<?>) body;
            byte[] out = new byte[list.size()];
            for (int i = 0; i < list.size(); i++) {
                Object e = list.get(i);
                out[i] = e instanceof Number ? (byte) (((Number) e).intValue() & 0xFF) : 0;
            }
            return out;
        }
        if (body.getClass().isArray() && !(body instanceof Object[])) {
            int n = java.lang.reflect.Array.getLength(body);
            byte[] out = new byte[n];
            for (int i = 0; i < n; i++) out[i] = (byte) (((Number) java.lang.reflect.Array.get(body, i)).intValue() & 0xFF);
            return out;
        }
        return null;
    }

    /** 判定是否二进制 POST（method=post 且 body 为字节序列）。 */
    public static boolean isBinaryPost(Map<String, Object> options) {
        return "post".equalsIgnoreCase(getMethod(options)) && binaryBody(options) != null;
    }

    /* ============ 内部工具 ============ */

    private static String bodyText(Object v) { return v == null ? "" : String.valueOf(v); }

    private static String str(Object v) { return v == null ? null : String.valueOf(v); }

    private static Integer integer(Object v) {
        if (v instanceof Number) return ((Number) v).intValue();
        if (v == null) return null;
        try { return Integer.valueOf(String.valueOf(v)); }
        catch (Throwable t) { return null; }
    }
}
