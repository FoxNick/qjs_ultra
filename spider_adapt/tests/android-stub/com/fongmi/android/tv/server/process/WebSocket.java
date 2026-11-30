package com.fongmi.android.tv.server.process;

import com.fongmi.android.tv.Setting;
import com.fongmi.android.tv.server.NanoWsd;

import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Map;
import java.util.Objects;

import fi.iki.elonen.NanoHTTPD;

public class WebSocket implements Process {
    private final static char[] ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/".toCharArray();
    public NanoWsd webSocket = null;
    public int timeout;

    private static String encodeBase64(byte[] buf) {
        int size = buf.length;
        char[] ar = new char[(size + 2) / 3 * 4];
        int a = 0;
        int i = 0;
        while (i < size) {
            byte b0 = buf[i++];
            byte b1 = i < size ? buf[i++] : 0;
            byte b2 = i < size ? buf[i++] : 0;

            int mask = 0x3F;
            ar[a++] = ALPHABET[b0 >> 2 & mask];
            ar[a++] = ALPHABET[(b0 << 4 | (b1 & 0xFF) >> 4) & mask];
            ar[a++] = ALPHABET[(b1 << 2 | (b2 & 0xFF) >> 6) & mask];
            ar[a++] = ALPHABET[b2 & mask];
        }
        switch (size % 3) {
            case 1:
                ar[--a] = '=';
            case 2:
                ar[--a] = '=';
        }
        return new String(ar);
    }

    private static String makeAcceptKey(String key) throws NoSuchAlgorithmException {
        MessageDigest md = MessageDigest.getInstance("SHA-1");
        String text = key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
        md.update(text.getBytes(), 0, text.length());
        byte[] sha1hash = md.digest();
        return encodeBase64(sha1hash);
    }

    private boolean isWebSocketConnectionHeader(Map<String, String> headers) {
        String connection = headers.get("connection");
        return connection != null && connection.toLowerCase().contains("Upgrade".toLowerCase());
    }

    @Override
    public boolean isRequest(NanoHTTPD.IHTTPSession session, String path) {
        if (!Setting.isWebSockerDebuger()) {
            if(webSocket != null) webSocket.releaseTimer();
            return false;
        }
        Map<String, String> headers = session.getHeaders();
        String upgrade = headers.get("upgrade");
        boolean isCorrectConnection = isWebSocketConnectionHeader(headers);
        boolean isUpgrade = "websocket".equalsIgnoreCase(upgrade);
        return isUpgrade && isCorrectConnection;
    }

    @Override
    public NanoHTTPD.Response doResponse(NanoHTTPD.IHTTPSession session, String path, Map<String, String> files) {
        Map<String, String> headers = session.getHeaders();
        if (!"13".equalsIgnoreCase(headers.get("sec-websocket-version"))) {
            return NanoHTTPD.newFixedLengthResponse(NanoHTTPD.Response.Status.BAD_REQUEST, NanoHTTPD.MIME_PLAINTEXT,
                    "Invalid Websocket-Version " + headers.get("sec-websocket-version"));
        }
        if (!headers.containsKey("sec-websocket-key")) {
            return NanoHTTPD.newFixedLengthResponse(NanoHTTPD.Response.Status.BAD_REQUEST, NanoHTTPD.MIME_PLAINTEXT, "Missing Websocket-Key");
        }

        webSocket = new NanoWsd(session, timeout);
        NanoHTTPD.Response handshakeResponse = webSocket.getHandshakeResponse();
        try {
            handshakeResponse.addHeader("sec-websocket-accept", makeAcceptKey(headers.get("sec-websocket-key")));
        } catch (NoSuchAlgorithmException e) {
            return NanoHTTPD.newFixedLengthResponse(NanoHTTPD.Response.Status.INTERNAL_ERROR, NanoHTTPD.MIME_PLAINTEXT,
                    "The SHA-1 Algorithm required for websockets is not available on the server.");
        }
        if (headers.containsKey("sec-websocket-protocol")) {
            handshakeResponse.addHeader("sec-websocket-protocol",
                    Objects.requireNonNull(headers.get("sec-websocket-protocol")).split(",")[0]);
        }
        return handshakeResponse;
    }
}
