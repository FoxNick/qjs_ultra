package com.fongmi.android.tv.server.process;

import android.text.TextUtils;

import com.fongmi.android.tv.api.config.DanmuConfig;
import com.fongmi.android.tv.bean.Config;
import com.fongmi.android.tv.bean.Device;
import com.fongmi.android.tv.bean.History;
import com.fongmi.android.tv.event.CastEvent;
import com.fongmi.android.tv.event.InputMsgEvent;
import com.fongmi.android.tv.event.RefreshEvent;
import com.fongmi.android.tv.event.ServerEvent;
import com.fongmi.android.tv.server.Nano;
import com.fongmi.android.tv.utils.FileUtil;
import com.github.catvod.utils.Path;

import java.net.URLEncoder;
import java.util.Map;
import java.util.Objects;

import fi.iki.elonen.NanoHTTPD;

public class Action implements Process {

    @Override
    public boolean isRequest(NanoHTTPD.IHTTPSession session, String path) {
        return "/action".equals(path);
    }

    @Override
    public NanoHTTPD.Response doResponse(NanoHTTPD.IHTTPSession session, String path, Map<String, String> files) {
        Map<String, String> params = session.getParms();
        switch (Objects.requireNonNullElse(params.get("do"), "")) {
            case "search":
                onSearch(params);
                return Nano.success();
            case "push":
                onPush(params);
                return Nano.success();
            case "setting":
                onSetting(params);
                return Nano.success();
            case "file":
                onFile(params);
                return Nano.success();
            case "refresh":
                onRefresh(params);
                return Nano.success();
            case "cast":
                onCast(params);
                return Nano.success();
            case "input":
                onInput(params);
                return Nano.success();
            default:
                return Nano.error(null);
        }
    }

    private void onSearch(Map<String, String> params) {
        String word = params.get("word");
        if (TextUtils.isEmpty(word)) return;
        ServerEvent.search(word);
    }

    private void onPush(Map<String, String> params) {
        String url = params.get("url");
        if (TextUtils.isEmpty(url)) return;
        ServerEvent.push(url);
    }

    private void onSetting(Map<String, String> params) {
        String text = params.get("text");
        String name = params.get("name");
        if (TextUtils.isEmpty(text)) return;
        ServerEvent.setting(text, name);
    }

    private void onFile(Map<String, String> params) {
        String path = params.get("path");
        if (TextUtils.isEmpty(path)) return;
        if (path.endsWith(".xml")) RefreshEvent.danmaku(path);
        else if (path.endsWith(".apk")) FileUtil.openFile(Path.local(path));
        else if (path.endsWith(".srt") || path.endsWith(".ssa") || path.endsWith(".ass")) RefreshEvent.subtitle(path);
        else ServerEvent.setting(path);
    }

    private void onRefresh(Map<String, String> params) {
        String type = params.get("type");
        String path = params.get("path");
        if (TextUtils.isEmpty(type)) return;
        switch (type) {
            case "detail":
                RefreshEvent.detail();
                break;
            case "player":
                RefreshEvent.player();
                break;
            case "danmaku":
                if (TextUtils.isEmpty(path)) break;
                if (path.startsWith("http") || path.startsWith("web") || path.startsWith("ws"))
                    RefreshEvent.danmaku(path);
                else if (!DanmuConfig.getUrl().isEmpty()) {
                    String[] info = path.split("&");
                    path = DanmuConfig.getUrl().replace("{name}", URLEncoder.encode(info[0])).replace("{js}", info[1]);
                    RefreshEvent.danmaku(path);
                }
                break;
            case "subtitle":
                RefreshEvent.subtitle(path);
                break;
        }
    }

    private void onCast(Map<String, String> params) {
        Config config = Config.objectFrom(params.get("config"));
        Device device = Device.objectFrom(params.get("device"));
        History history = History.objectFrom(params.get("history"));
        CastEvent.post(Config.find(config), device, history);
    }

    private void onInput(Map<String, String> params) {
        String msg = params.get("text");
        InputMsgEvent.send(msg);
    }
}
