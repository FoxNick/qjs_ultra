package com.fongmi.android.tv.server;

import android.text.TextUtils;
import android.util.Base64;

import com.fongmi.android.tv.api.config.VodConfig;
import com.fongmi.android.tv.bean.Device;
import com.fongmi.android.tv.server.process.Action;
import com.fongmi.android.tv.server.process.Cache;
import com.fongmi.android.tv.server.process.Local;
import com.fongmi.android.tv.server.process.Process;
import com.fongmi.android.tv.server.process.WebSocket;
import com.fongmi.android.tv.utils.MTProxyDownload;
import com.fongmi.javetds.V8ValueConverter;
import com.fongmi.quickjs.bean.Req;
import com.fongmi.quickjs.utils.Connect;
import com.github.catvod.net.OkHttp;
import com.github.catvod.utils.Asset;
import com.github.catvod.utils.Path;
import com.github.catvod.utils.Util;
import com.github.catvod.utils.log.LOG;
import com.github.catvod.utils.log.event.LogEvent;
import com.google.common.net.HttpHeaders;
import com.google.gson.Gson;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import org.greenrobot.eventbus.EventBus;
import org.greenrobot.eventbus.Subscribe;
import org.greenrobot.eventbus.ThreadMode;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.LinkedBlockingDeque;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import fi.iki.elonen.NanoHTTPD;
import okhttp3.Headers;

public class Nano extends NanoHTTPD {

    private List<Process> process;
    private WebSocket webSocket;
    private MTProxyDownload downloader;
    private FastifyRoute route;

    public Nano(int port) {
        super(port);
        addProcess();
    }

    private void addProcess() {
        process = new ArrayList<>();
        process.add(new Action());
        process.add(new Cache());
        process.add(new Local());
        process.add(webSocket = new WebSocket());
        initRoutes();
    }

    public FastifyRoute getRoute() {
        return route;
    }

    public static Response success() {
        return success("OK");
    }

    public static Response success(String text) {
        return newFixedLengthResponse(Response.Status.OK, MIME_PLAINTEXT, text);
    }
    public static Response json(String json) {
        return newFixedLengthResponse(Response.Status.OK, "application/json; charset=utf-8", json);
    }
    public static Response error(String text) {
        return error(Response.Status.INTERNAL_ERROR, text);
    }

    public static Response error(Response.IStatus status, String text) {
        return newFixedLengthResponse(status, MIME_PLAINTEXT, text);
    }

    public static Response redirect(String url, Map<String, String> headers) {
        Response response = newFixedLengthResponse(Response.Status.REDIRECT, MIME_HTML, "");
        for (Map.Entry<String, String> entry : headers.entrySet())
            response.addHeader(entry.getKey(), entry.getValue());
        response.addHeader(HttpHeaders.LOCATION, url);
        return response;
    }

    private void initRoutes() {
        route = new FastifyRoute();
        // Proxy 接口的路径路由方式
        route.get("/proxy/:mod/:sourceKey/*", this::proxyRoute);
        route.get("/parse/:name", this::parseRoute);
        route.get("/json/:filename*", new FastifyRoute.Handler() {
            @Override
            public Response handle(IHTTPSession session, Map<String, String> params) {
                String filename = params.get("filename");
                if(filename != null && !filename.endsWith(".json")) return success(Path.read(Path.rootPath() + "/tvbox/drpy-node/json/" + filename));
                if(filename != null && filename.endsWith(".json")) return json(Path.read(Path.rootPath() + "/tvbox/drpy-node/json/" + filename));
                return success();
            }
        });
    }

    @SuppressWarnings("unchecked")
    private Response parseRoute(IHTTPSession session, Map<String, String> params) {
        try {
            String name = params.get("name");
            Map<String, String> param = session.getParms();
            param.put("parse", name);
            param.putAll(session.getHeaders());
            Map<String, Object> rs = VodConfig.get().parseLocal(param);
            if(rs == null) return error("node解析错误：rs为空");
            Response responsesp = newFixedLengthResponse(Response.Status.lookup((Integer)rs.get("code")), (String) rs.get("type"), V8ValueConverter.stringify(rs));
            if (rs.containsKey("header")) {
                for (Map.Entry<Object, Object> entry : ((Map<Object, Object>) rs.get("header")).entrySet())
                    responsesp.addHeader(entry.getKey().toString(), entry.getValue().toString());
            }
            return responsesp;
        } catch (Exception e) {
            return error(e.getMessage());
        }
    }

    @SuppressWarnings("unchecked")
    private Response proxyRoute(IHTTPSession session, Map<String, String> params) {
        try {
            String mod = params.get("mod");
            String sourceKey = params.get("sourceKey");
            String proxyPath = params.get("*");
            Map<String, String> param = session.getParms();
            param.put("do", mod);
            param.put("siteKey", sourceKey);
            param.put("url", proxyPath);
            param.putAll(session.getHeaders());
            Object[] rs = VodConfig.get().proxyLocal(param);

            if(rs.length < 1) return error("node代理错误：rs为空");
            if (rs[0] instanceof Response)
                return (Response) rs[0];

            Response responsesp = newChunkedResponse(Response.Status.lookup((Integer) rs[0]), (String) rs[1], (InputStream) rs[2]);
            if (rs.length > 3 && rs[3] != null) {
                for (Map.Entry<Object, Object> entry : ((Map<Object, Object>) rs[3]).entrySet())
                    responsesp.addHeader(entry.getKey().toString(), entry.getValue().toString());
            }
            return responsesp;
        } catch (Exception e) {
            return error(e.getMessage());
        }
    }
    @Override
    public Response serve(IHTTPSession session) {
        String url = session.getUri().trim();
        Map<String, String> files = new HashMap<>();
        if (url.contains("?")) url = url.substring(0, url.indexOf('?'));
        
        // 检查路由
        if (route != null) {
            Response routeResponse = route.handle(session);
            if (routeResponse != null) {
                return routeResponse;
            }
        }
        
        if (url.startsWith("/multithread")) return multithread(session);
        if (url.startsWith("/castproxy")) return castproxy(session);
        if (url.startsWith("/proxy")) return proxy(session);
        if (url.startsWith("/device")) return success(Device.get().toString());
        if (url.startsWith("/license"))
            return success(new String(Base64.decode(url.substring(9), Base64.DEFAULT)));
        if (session.getMethod() == Method.POST) {
            parse(session, files);
            String postData = files.get("postData");
            if (url.startsWith("/bf") && postData != null) {
                return proxyMultiRequest(JsonParser.parseString(postData).getAsJsonArray());
            }
        }
        for (Process process : process)
            if (process.isRequest(session, url)) return process.doResponse(session, url, files);
        return getAssets(url.substring(1));
    }

    private void parse(IHTTPSession session, Map<String, String> files) {
        String ct = session.getHeaders().get("content-type");
        if (ct != null && ct.toLowerCase().contains("multipart/form-data") && !ct.toLowerCase().contains("charset=")) {
            Matcher matcher = Pattern.compile("[ |\t]*(boundary[ |\t]*=[ |\t]*['|\"]?[^\"^'^;^,]*['|\"]?)", Pattern.CASE_INSENSITIVE).matcher(ct);
            String boundary = matcher.find() ? matcher.group(1) : null;
            if (boundary != null)
                session.getHeaders().put("content-type", "multipart/form-data; charset=utf-8; " + boundary);
        }
        try {
            session.parseBody(files);
        } catch (Exception ignored) {
        }
    }

    public static Map<String, String> removeHeaders(Map<String, String> headers) {
        headers.remove("do");
        headers.remove("url");
        headers.remove("host");
        headers.remove("remote-addr");
        headers.remove("http-client-ip");
        return headers;
    }

    private Response multithread(IHTTPSession session) {
        try {
            String url = session.getQueryParameterString().substring(4);
            if(downloader != null) downloader.stop();
            downloader = new MTProxyDownload(url, removeHeaders(session.getHeaders()));
            return downloader.start();
        } catch (Exception e) {
            e.printStackTrace();
            return null;
        }
    }
    @SuppressWarnings("unchecked")
    private Response proxy(IHTTPSession session) {
        try {
            Map<String, String> params = session.getParms();
            params.putAll(session.getHeaders());
            Object[] rs = VodConfig.get().proxyLocal(params);
            if(rs.length < 1) return error("node代理错误：rs为空");
            if (rs[0] instanceof Response)
                return (Response) rs[0];

            Response responsesp = newChunkedResponse(Response.Status.lookup((Integer) rs[0]), (String) rs[1], (InputStream) rs[2]);
            if (rs.length > 3 && rs[3] != null) {
                for (Map.Entry<Object, Object> entry : ((Map<Object, Object>) rs[3]).entrySet())
                    responsesp.addHeader(entry.getKey().toString(), entry.getValue().toString());
            }
            return responsesp;
        } catch (Exception e) {
            return error(e.getMessage());
        }
    }

    private Response castproxy(IHTTPSession session) {
        try {
            Map<String, String> params = session.getParms();
            String url = new String(Util.decode(params.get("url"), Util.URL_SAFE_DC));
            Map<String, String> header = Util.decode2(params.get("header"));

            params.putAll(session.getHeaders());
            List<String> keys = Arrays.asList("referer", "icy-metadata", "range", "connection", "accept-encoding", "user-agent");
            for (String key : params.keySet()) {
                if (keys.contains(key.toLowerCase())) {
                    header.put(key, params.get(key));
                }
            }
            if (url.contains(".m3u8")) {
                okhttp3.Response response = OkHttp.newCall(url, Headers.of(header)).execute();
                String m3u8Content = readInputStream(response.body().byteStream());
                return newFixedLengthResponse(Response.Status.OK, "application/vnd.apple.mpegurl", m3Proxy(url, m3u8Content));
            }
            return new MTProxyDownload(url, header).start();
        } catch (Exception e) {
            return error(e.getMessage());
        }
    }

    private static String m3Proxy(String url, String data) {
        String[] lines = data.strip().split("\n");
        String lastR = url.substring(0, url.lastIndexOf('/'));
        java.net.URI parsedUrl = java.net.URI.create(url);
        String durl = parsedUrl.getScheme() + "://" + parsedUrl.getHost();
        for (int i = 0; i < lines.length; i++) {
            if (!lines[i].startsWith("#EXT")) {
                if (!lines[i].startsWith("http")) {
                    String domain = lines[i].split("/").length < 2 ? lastR : durl;
                    lines[i] = domain + (lines[i].startsWith("/") ? "" : "/") + lines[i];
                }
            }
        }
        return String.join("\n", lines);
    }

    private String readInputStream(InputStream inputStream) throws IOException {
        StringBuilder resultStringBuilder = new StringBuilder();
        try (BufferedReader br = new BufferedReader(new InputStreamReader(inputStream))) {
            String line;
            while ((line = br.readLine()) != null) {
                resultStringBuilder.append(line).append("\n");
            }
        }
        return resultStringBuilder.toString();
    }


    private Response proxyMultiRequest(JsonArray data) {
        try {
            Map<Integer, String> indexMap = new ConcurrentHashMap<>();
            CountDownLatch countDownLatch = new CountDownLatch(data.size());
            int maxThread = Math.min(data.size(), 16);
            ExecutorService threadPool = new ThreadPoolExecutor(maxThread, maxThread,
                    0L, TimeUnit.SECONDS, new LinkedBlockingDeque<>(4096));

            for (int i = 0; i < data.size(); i++) {
                JsonObject obj = (JsonObject) data.get(i);
                String url = obj.get("url").getAsString();
                JsonObject options = obj.get("options").getAsJsonObject();
                if (TextUtils.isEmpty(url)) {
                    countDownLatch.countDown();
                    continue;
                }
                int finalI = i;
                threadPool.execute(() -> {
                    long start = System.currentTimeMillis();
                    try {
                        Req req = Req.objectFrom(new Gson().toJson(options));
                        okhttp3.Response res = Connect.to(url, req).execute();
                        JsonObject headers = new JsonObject();
                        for (Map.Entry<String, List<String>> entry : res.headers().toMultimap().entrySet()) {
                            if (entry.getValue().size() == 1)
                                headers.addProperty(entry.getKey(), entry.getValue().get(0));
                            if (entry.getValue().size() >= 2)
                                headers.addProperty(entry.getKey(), String.join(";", entry.getValue()));
                        }

                        JsonObject jsonObject = new JsonObject();
                        jsonObject.addProperty("index", finalI + "");
                        jsonObject.addProperty("url", url);
                        jsonObject.addProperty("code", res.code());
                        jsonObject.add("headers", headers);

                        if (req.getBuffer() == 0) {
                            jsonObject.addProperty("content", new String(res.body().bytes(), req.getCharset()));
                        } else if (req.getBuffer() == 1) {
                            JsonArray array = new JsonArray();
                            for (byte aByte : res.body().bytes()) {
                                array.add((int) aByte);
                            }
                            jsonObject.add("content", array);
                        } else if (req.getBuffer() == 2) {
                            jsonObject.addProperty("content", Base64.encodeToString(res.body().bytes(), Base64.DEFAULT | Base64.NO_WRAP));
                        }
                        indexMap.put(finalI, jsonObject.get("content").getAsString());
                    } catch (IOException e) {
                        e.printStackTrace();
                    } finally {
                        countDownLatch.countDown();//每次调用CountDown()，计数减1
                        LOG.e("js task end, used " + (System.currentTimeMillis() - start) + "毫秒");
                    }

                });
            }

            try {
                //await()函数会阻塞等待线程的执行，直到计数为0
                countDownLatch.await(data.size() / 16 * 10 + 10, TimeUnit.SECONDS);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt(); // 重新中断线程
                e.printStackTrace();
            }
            try {
                if (!threadPool.isShutdown() && !threadPool.isTerminated()) {
                    threadPool.shutdown();//关闭线程池
                }
            } catch (Exception e) {
                e.printStackTrace();
            }

            String[] sdata = new String[data.size()];
            for (Map.Entry<Integer, String> entry : indexMap.entrySet()) {
                sdata[entry.getKey()] = entry.getValue();
            }

            return newFixedLengthResponse(Response.Status.OK, NanoHTTPD.MIME_PLAINTEXT, new Gson().toJson(sdata));
        } catch (Throwable th) {
            return newFixedLengthResponse(Response.Status.OK, NanoHTTPD.MIME_PLAINTEXT, th.getMessage());
        }
    }

    private Response getAssets(String path) {
        try {
            if (path.isEmpty()) path = "index.html";
            InputStream is = Asset.open(path);
            return newFixedLengthResponse(Response.Status.OK, getMimeTypeForFile(path), is, is.available());
        } catch (IOException e) {
            return newFixedLengthResponse(Response.Status.NOT_FOUND, MIME_HTML, null);
        }
    }

    @Override
    public void start(int timeout, boolean daemon) throws IOException {
        webSocket.timeout = timeout;
        super.start(timeout, daemon);
        EventBus.getDefault().register(this);
    }

    @Override
    public void stop() {
        super.stop();
        if(downloader != null) downloader.stop();
        downloader = null;
        EventBus.getDefault().unregister(this);
    }

    @Subscribe(threadMode = ThreadMode.ASYNC)
    public void onReceiveEvent(LogEvent logEvent) {
        if (webSocket.webSocket != null && logEvent != null) {
            if (isAlive()) webSocket.webSocket.ReceiveEvent(logEvent);
        }
    }

}
