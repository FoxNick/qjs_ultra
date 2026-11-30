package com.fongmi.quickjs.utils;

import android.text.TextUtils;

import com.fongmi.quickjs.bean.Req;
import com.github.catvod.net.OkHttp;
import com.github.catvod.utils.Json;
import com.github.catvod.utils.Util;

import java.security.SecureRandom;
import java.util.Map;

import okhttp3.Call;
import okhttp3.FormBody;
import okhttp3.Headers;
import okhttp3.MediaType;
import okhttp3.MultipartBody;
import okhttp3.Request;
import okhttp3.RequestBody;

/** 从 main.zip 原版移植（去掉 QuickJSContext 相关）：Nano 的 /bf batchFetch 用它发包。 */
public class Connect {

    public static Call to(String url, Req req) {
        okhttp3.OkHttpClient client = OkHttp.client(req.isRedirect(), req.getTimeout());
        return client.newCall(getRequest(url, req, Headers.of(req.getHeader() == null ? java.util.Collections.emptyMap() : req.getHeader())));
    }

    private static Request getRequest(String url, Req req, Headers headers) {
        if (req.getMethod().equalsIgnoreCase("post")) {
            return new Request.Builder().url(url).headers(headers).post(getPostBody(req, headers.get(Util.CONTENT_TYPE))).build();
        } else if (req.getMethod().equalsIgnoreCase("header")) {
            return new Request.Builder().url(url).headers(headers).head().build();
        } else {
            return new Request.Builder().url(url).headers(headers).get().build();
        }
    }

    private static RequestBody getPostBody(Req req, String contentType) {
        if (req.getData() == null && contentType != null) return RequestBody.create(req.getBody(), MediaType.get(contentType));
        if (req.getBody() != null) {
            if (contentType != null) {
                if (contentType.contains("json")) return getBody(req);
                if (contentType.contains("form-data")) return getFormDataBody(req);
                if (contentType.contains("form-urlencoded")) {
                    if (req.isRejectCoding() || "json".equals(req.getPostType())) return getBody(req, contentType);
                    else return getFormBody(req);
                }
            }
            if ("json".equals(req.getPostType())) return getBody(req);
            if ("form".equals(req.getPostType())) return getFormBody(req);
            if ("form-data".equals(req.getPostType())) return getFormDataBody(req);
        }
        return RequestBody.create("", null);
    }

    private static RequestBody getBody(Req req, String contentType) {
        return RequestBody.create(req.getBody(), MediaType.get(contentType));
    }

    private static RequestBody getBody(Req req) {
        return RequestBody.create(req.getBody(), MediaType.get("application/json; charset=utf-8"));
    }

    private static RequestBody getFormBody(Req req) {
        FormBody.Builder builder = new FormBody.Builder();
        Map<String, String> params = Json.toMap(req.getBody());
        if (params != null) for (Map.Entry<String, String> e : params.entrySet()) builder.add(e.getKey(), e.getValue());
        return builder.build();
    }

    private static RequestBody getFormDataBody(Req req) {
        String boundary = "----OkHttpFormBoundary" + new SecureRandom().nextInt(42949) + "" + new SecureRandom().nextInt(67296);
        MultipartBody.Builder builder = new MultipartBody.Builder(boundary).setType(MultipartBody.FORM);
        Map<String, String> params = Json.toMap(Json.parse(req.getBody()));
        if (params != null) for (Map.Entry<String, String> e : params.entrySet()) builder.addFormDataPart(e.getKey(), e.getValue());
        return builder.build();
    }
}
