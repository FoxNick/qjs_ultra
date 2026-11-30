package com.fongmi.android.tv.server;

import com.fongmi.android.tv.Setting;
import com.fongmi.android.tv.event.InputMsgEvent;
import com.github.catvod.utils.log.LOG;
import com.github.catvod.utils.log.event.LogEvent;

import java.io.IOException;
import java.text.DateFormat;
import java.text.SimpleDateFormat;
import java.util.Locale;
import java.util.Timer;
import java.util.TimerTask;
import java.util.concurrent.atomic.AtomicReference;

import fi.iki.elonen.NanoHTTPD;
import fi.iki.elonen.NanoWSD;

public class NanoWsd extends NanoWSD.WebSocket {
    private final AtomicReference<NanoWSD.WebSocket> wsReference;
    private Timer timer;

    private Timer getTimer() {
        return timer == null ? timer = new Timer(true) : timer;
    }

    public void releaseTimer() {
        if (timer != null) {
            timer.cancel();
            timer = null;
        }
    }

    public NanoWsd(NanoHTTPD.IHTTPSession handshakeRequest, int timeout) {
        super(handshakeRequest);
        wsReference = new AtomicReference<>();
        getTimer().schedule(new TimerTask() {
            @Override
            public void run() {
                if (!Setting.isWebSockerDebuger()) {
                    releaseTimer();
                    return;
                }
                synchronized (wsReference) {
                    try {
                        NanoWSD.WebSocket wsSocket = wsReference.get();
                        if (wsSocket != null && wsSocket.isOpen()) {
                            wsSocket.ping(" ".getBytes());
                        }
                    } catch (Throwable e) {
                        LOG.e("WebSocket", e);
                    }
                }
            }
        }, 0, timeout * 3L / 4);
    }

    public void ReceiveEvent(LogEvent logEvent) {
        synchronized (wsReference) {
            try {
                NanoWSD.WebSocket wsSocket = wsReference.get();
                if (wsSocket != null && wsSocket.isOpen()) {
                    wsSocket.send(">>>>" + "[" + logEvent.getLevel() + "] " + logEvent.getTag());
                    wsSocket.send("[" + logEvent.getLevel() + "]" + logEvent.getText());
                }
            } catch (Throwable e) {
                LOG.e("WebSocket", e);
            }
        }
    }

    @Override
    protected void onOpen() {
        synchronized (wsReference) {
            wsReference.set(this);
        }
    }

    @Override
    protected void onClose(NanoWSD.WebSocketFrame.CloseCode code, String reason, boolean initiatedByRemote) {
        try {
            send("服务关闭");
            releaseTimer();
        } catch (IOException e) {
            LOG.e("WebSocket", e);
        }
    }

    @Override
    protected void onMessage(NanoWSD.WebSocketFrame message) {
        String tag = message.getTextPayload();
        try {
            send(tag);
            InputMsgEvent.send(tag);
        } catch (IOException e) {
            LOG.e("WebSocket", e);
        }
    }

    @Override
    protected void onPong(NanoWSD.WebSocketFrame pong) {

    }

    @Override
    protected void onException(IOException exception) {
        try {
            send(exception.getMessage());
        } catch (IOException e) {
            LOG.e("WebSocket", e);
        }
    }
}
