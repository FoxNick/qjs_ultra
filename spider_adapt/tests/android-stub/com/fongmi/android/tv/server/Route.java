package com.fongmi.android.tv.server;

import fi.iki.elonen.NanoHTTPD.IHTTPSession;
import fi.iki.elonen.NanoHTTPD.Response;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public class Route {

    private static class RouteHandler {
        String method;
        String path;
        Pattern pattern;
        List<String> paramNames;
        Handler handler;

        RouteHandler(String method, String path, Handler handler) {
            this.method = method;
            this.path = path;
            this.handler = handler;
            this.paramNames = new ArrayList<>();
            this.pattern = compilePattern(path);
        }

        // Java
        private Pattern compilePattern(String path) {
            if (path == null || path.isEmpty()) path = "/";
            if (!path.startsWith("/")) path = "/" + path;

            StringBuilder sb = new StringBuilder();
            sb.append('^');

            String[] parts = path.split("/");
            for (String p : parts) {
                if (p.isEmpty()) continue;
                sb.append('/');

                if (p.startsWith(":") && p.endsWith("*") && p.length() > 2) {
                    String name = p.substring(1, p.length() - 1);
                    paramNames.add(name);
                    sb.append("(.+?)");
                } else if (p.startsWith(":")) {
                    String name = p.substring(1);
                    paramNames.add(name);
                    sb.append("([^/]+)");
                } else if (p.equals("*")) {
                    String genName = "_path" + paramNames.size();
                    paramNames.add(genName);
                    sb.append("(.+?)");
                } else {
                    sb.append(Pattern.quote(p));
                }
            }
            sb.append("/?$");
            return Pattern.compile(sb.toString());
        }

        boolean matches(String method, String path) {
            if (!this.method.equalsIgnoreCase(method)) return false;
            return pattern.matcher(path).matches();
        }

        Map<String, String> extractParams(String path) {
            Map<String, String> params = new HashMap<>();
            Matcher matcher = pattern.matcher(path);
            if (matcher.matches()) {
                for (int i = 0; i < paramNames.size(); i++) {
                    params.put(paramNames.get(i), matcher.group(i + 1));
                }
            }
            return params;
        }
    }

    public interface Handler {
        Response handle(IHTTPSession session, Map<String, String> params);
    }

    private List<RouteHandler> routes;

    public Route() {
        this.routes = new ArrayList<>();
    }

    public Route get(String path, Handler handler) {
        routes.add(new RouteHandler("GET", path, handler));
        return this;
    }

    public Route post(String path, Handler handler) {
        routes.add(new RouteHandler("POST", path, handler));
        return this;
    }

    public Response handle(IHTTPSession session) {
        String method = session.getMethod().name();
        String path = session.getUri().trim();
        if (path.contains("?")) path = path.substring(0, path.indexOf('?'));

        for (RouteHandler route : routes) {
            if (route.matches(method, path)) {
                Map<String, String> params = route.extractParams(path);
                return route.handler.handle(session, params);
            }
        }
        return null;
    }

    public boolean hasRoute(String method, String path) {
        if (path.contains("?")) path = path.substring(0, path.indexOf('?'));
        for (RouteHandler route : routes) {
            if (route.matches(method, path)) {
                return true;
            }
        }
        return false;
    }
}
