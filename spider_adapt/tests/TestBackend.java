import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * 纯 Java 测试后端：真实本地 HttpServer（真实地址 127.0.0.1:port）。
 *
 * <p>所有请求由真实 OkHttp.client().newCall().execute/enqueue 发出，经 TCP 到本地 HttpServer。
 * 测试 JS 源里的 URL 直接写真实的 http://127.0.0.1:port/...（由 {@link #base()} 注入），
 * 无任何假域名重写。同时把 Java 端本地代理端口 Proxy.getPort() 指向本 server，
 * 用于 batchFetch/proxy 这类「Java 端代理接口」测试——这是 HttpServer 的正当用途。
 * 响应按 path 前缀精确注册，支持延迟（乱序并发验证）与请求体捕获。零自造业务后端。
 */
final class TestBackend implements AutoCloseable {
    private final HttpServer server;
    private final int port;
    private final Map<String, Responder> routes = new ConcurrentHashMap<>();
    private final Responder fallback;
    private final List<Captured> captured = new CopyOnWriteArrayList<>();
    private final AtomicInteger calls = new AtomicInteger();

    /** Java 端本地代理 servlet：把 ?do=js&url=... 请求回调到 Spider.proxyAsync()，转成真实 HTTP 响应。 */
    interface ProxyHandler {
        ProxyResult proxy(String payload, Map<String, String> params);
    }
    /** 代理响应：[status, contentType, body, headers] 的 Java 表达。body 已是最终字节。 */
    static final class ProxyResult {
        final int status;
        final String contentType;
        final byte[] body;
        final Map<String, String> headers;
        ProxyResult(int status, String contentType, byte[] body, Map<String, String> headers) {
            this.status = status; this.contentType = contentType; this.body = body; this.headers = headers;
        }
        static ProxyResult of(int status, String contentType, String text) {
            return new ProxyResult(status, contentType,
                    text == null ? new byte[0] : text.getBytes(StandardCharsets.UTF_8), null);
        }
        static ProxyResult bytes(int status, String contentType, byte[] bytes) {
            return new ProxyResult(status, contentType, bytes == null ? new byte[0] : bytes, null);
        }
    }
    private final Map<String, ProxyHandler> proxyBySite = new ConcurrentHashMap<>();
    private volatile ProxyHandler defaultProxy;
    private final AtomicInteger proxyCalls = new AtomicInteger();

    /** 一条响应规则：content + 延迟毫秒 + 可选 contentType + 可选状态码(默认200)。 */
    static final class Responder {
        final String content;
        final int delayMs;
        final String contentType;
        final byte[] binary;
        int status = 200;
        Map<String, String> extraHeaders = null;
        Responder(String content, int delayMs, String contentType) {
            this.content = content; this.delayMs = delayMs; this.contentType = contentType; this.binary = null;
        }
        Responder(byte[] binary, int delayMs, String contentType) {
            this.content = null; this.delayMs = delayMs; this.contentType = contentType; this.binary = binary;
        }
        /** 链式设置状态码（供 4xx/5xx 响应测试）。 */
        Responder status(int code) { this.status = code; return this; }
        /** 链式附加响应头（供 set-cookie 等测试）。 */
        Responder headers(Map<String, String> h) { this.extraHeaders = h; return this; }
    }

    static final class Captured {
        final String method;
        final String path;
        final String query;
        final Map<String, String> headers = new LinkedHashMap<>();
        final byte[] body;
        Captured(String method, String path, String query, byte[] body,
                 com.sun.net.httpserver.Headers h) {
            this.method = method; this.path = path; this.query = query; this.body = body;
            for (String k : h.keySet()) {
                List<String> v = h.get(k);
                if (v != null && !v.isEmpty()) headers.put(k, v.get(0));
            }
        }
    }

    TestBackend() throws IOException {
        this(null);
    }

    TestBackend(Responder def) throws IOException {
        this.fallback = def == null ? new Responder("", 0, "application/json; charset=utf-8") : def;
        this.server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        this.port = server.getAddress().getPort();
        this.server.createContext("/", this::handle);
        this.server.setExecutor(java.util.concurrent.Executors.newCachedThreadPool(r -> {
            Thread t = new Thread(r, "test-http"); t.setDaemon(true); return t;
        }));
        this.server.start();
        // Java 端本地代理端口指向本 server（原版 Proxy.getPort()）：batchFetch/proxy 走真实代理接口
        com.github.catvod.Proxy.set(port);
    }

    int port() { return port; }
    String base() { return "http://127.0.0.1:" + port; }
    int calls() { return calls.get(); }
    int proxyCalls() { return proxyCalls.get(); }

    /** 注册指定 siteKey 的代理处理器（对应 cat 源 proxyLocal 的 siteKey 路由）。 */
    TestBackend proxyFor(String siteKey, ProxyHandler h) { proxyBySite.put(siteKey, h); return this; }
    /** 默认代理处理器：siteKey 未注册或缺失时兜底。 */
    TestBackend proxyDefault(ProxyHandler h) { this.defaultProxy = h; return this; }
    /** getProxy(true) 返回的完整本地代理基址（真实地址，对接本 HttpServer 的 ?do=js servlet）。 */
    String proxyBase() { return base() + "?do=js"; }

    /** 注册 path 前缀（不含 query）的响应。 */
    TestBackend respond(String pathContains, String content) {
        routes.put(pathContains, new Responder(content, 0, "application/json; charset=utf-8"));
        return this;
    }

    TestBackend respond(String pathContains, String content, int delayMs) {
        routes.put(pathContains, new Responder(content, delayMs, "application/json; charset=utf-8"));
        return this;
    }

    TestBackend respondBinary(String pathContains, byte[] bytes, String contentType) {
        routes.put(pathContains, new Responder(bytes, 0, contentType));
        return this;
    }

    /** 函数式路由：按 method/path/query/请求体动态决定响应（支持乱序延迟、回显等）。 */
    interface Dynamic {
        Responder reply(String method, String path, String query, byte[] body, Map<String, String> headers);
    }
    private volatile Dynamic dynamic;

    TestBackend dynamic(Dynamic d) { this.dynamic = d; return this; }

    /** 记录最近一次捕获的请求。 */
    Captured last() { return captured.isEmpty() ? null : captured.get(captured.size() - 1); }
    List<Captured> all() { return new ArrayList<>(captured); }

    private void handle(HttpExchange ex) throws IOException {
        calls.incrementAndGet();
        String path = ex.getRequestURI().getPath();
        String query = ex.getRequestURI().getQuery();
        byte[] reqBody = readAll(ex.getRequestBody());
        captured.add(new Captured(ex.getRequestMethod(), path, query, reqBody, ex.getRequestHeaders()));

        // Java 端本地代理接口：getProxy() → http://127.0.0.1:<port>?do=js&url=<payload>
        // 命中后回调 JS proxy()，把 [code,ct,body,headers] 转成真实 HTTP 响应，形成闭环。
        if (query != null && "js".equals(queryParam(query, "do"))) {
            handleProxy(ex, query);
            return;
        }

        Responder r = null;
        Dynamic dyn = dynamic;
        if (dyn != null) r = dyn.reply(ex.getRequestMethod(), path, query, reqBody, captured.get(captured.size() - 1).headers);
        if (r == null) {
            for (Map.Entry<String, Responder> e : routes.entrySet()) {
                if (path.contains(e.getKey()) || (query != null && query.contains(e.getKey()))) { r = e.getValue(); break; }
            }
        }
        if (r == null) r = fallback;
        if (r.delayMs > 0) {
            try { Thread.sleep(r.delayMs); } catch (InterruptedException ie) { Thread.currentThread().interrupt(); }
        }
        byte[] out = r.binary != null ? r.binary : r.content.getBytes(StandardCharsets.UTF_8);
        String ct = r.contentType == null ? "application/octet-stream" : r.contentType;
        ex.getResponseHeaders().set("Content-Type", ct);
        if (r.extraHeaders != null)
            for (Map.Entry<String, String> eh : r.extraHeaders.entrySet())
                ex.getResponseHeaders().add(eh.getKey(), eh.getValue());
        ex.sendResponseHeaders(r.status, out.length);
        try (OutputStream os = ex.getResponseBody()) { os.write(out); }
    }

    /** 解析 ?do=js 代理请求：取 url payload + 其它参数，选 handler，回调 JS proxy，写真实 HTTP 响应。 */
    private void handleProxy(HttpExchange ex, String query) throws IOException {
        proxyCalls.incrementAndGet();
        Map<String, String> params = new LinkedHashMap<>();
        for (String part : query.split("&")) {
            int i = part.indexOf('=');
            if (i < 0) continue;
            try {
                params.put(part.substring(0, i), java.net.URLDecoder.decode(part.substring(i + 1), "UTF-8"));
            } catch (Exception e) {
                params.put(part.substring(0, i), part.substring(i + 1));
            }
        }
        String payload = params.getOrDefault("url", "");
        String site = params.get("siteKey");
        ProxyHandler handler = (site != null && !site.isEmpty()) ? proxyBySite.get(site) : null;
        if (handler == null) handler = defaultProxy;

        ProxyResult res;
        if (handler == null) {
            res = ProxyResult.of(502, "text/plain; charset=utf-8", "no proxy handler");
        } else {
            try {
                res = handler.proxy(payload, params);
                if (res == null) res = ProxyResult.of(502, "text/plain; charset=utf-8", "proxy returned null");
            } catch (Throwable t) {
                res = ProxyResult.of(502, "text/plain; charset=utf-8",
                        "proxy error: " + t.getClass().getSimpleName() + " " + t.getMessage());
            }
        }
        byte[] out = res.body == null ? new byte[0] : res.body;
        if (res.headers != null) {
            for (Map.Entry<String, String> e : res.headers.entrySet()) {
                if (e.getKey() != null && e.getValue() != null) ex.getResponseHeaders().set(e.getKey(), e.getValue());
            }
        }
        if (!ex.getResponseHeaders().containsKey("Content-Type"))
            ex.getResponseHeaders().set("Content-Type", res.contentType == null ? "application/octet-stream" : res.contentType);
        ex.sendResponseHeaders(res.status, out.length == 0 ? -1 : out.length);
        if (out.length > 0) try (OutputStream os = ex.getResponseBody()) { os.write(out); }
    }

    /** 取 query 中某个参数（不解码，do/from 等无需解码）。 */
    private static String queryParam(String query, String name) {
        for (String part : query.split("&")) {
            int i = part.indexOf('=');
            if (i > 0 && part.substring(0, i).equals(name)) return part.substring(i + 1);
        }
        return "";
    }

    private static byte[] readAll(InputStream is) throws IOException {
        try (ByteArrayOutputStream bos = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192]; int n;
            while ((n = is.read(buf)) != -1) bos.write(buf, 0, n);
            return bos.toByteArray();
        }
    }

    @Override public void close() {
        server.stop(0);
    }
}
