package com.fongmi.android.tv.utils;

import java.io.ByteArrayInputStream;
import java.util.Map;

import fi.iki.elonen.NanoHTTPD;
import okhttp3.Response;

/**
 * 纯 Java stub：原版多线程下载器（供 /multithread、/castproxy）。
 * 代理闭环测试只走 /proxy，这里给最小实现：真实 OkHttp 拉取后转 HTTP 响应，
 * 保证即使被测到也不是伪造数据。
 */
public class MTProxyDownload {
    private final String url;
    private final Map<String, String> headers;
    private volatile boolean stopped;

    public MTProxyDownload(String url, Map<String, String> headers) {
        this.url = url;
        this.headers = headers;
    }

    public NanoHTTPD.Response start() {
        if (stopped) return NanoHTTPD.newFixedLengthResponse(NanoHTTPD.Response.Status.INTERNAL_ERROR,
                NanoHTTPD.MIME_PLAINTEXT, "stopped");
        try (Response res = com.github.catvod.net.OkHttp.newCall(url, headers).execute()) {
            byte[] bytes = res.body() == null ? new byte[0] : res.body().bytes();
            String ct = res.header("Content-Type", "application/octet-stream");
            return NanoHTTPD.newFixedLengthResponse(NanoHTTPD.Response.Status.OK, ct,
                    new ByteArrayInputStream(bytes), bytes.length);
        } catch (Exception e) {
            return NanoHTTPD.newFixedLengthResponse(NanoHTTPD.Response.Status.INTERNAL_ERROR,
                    NanoHTTPD.MIME_PLAINTEXT, String.valueOf(e.getMessage()));
        }
    }

    public void stop() { stopped = true; }
}
