package app.chat.support;

import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/** 假的文档服务器：测试把「改好的文件」放在某个路径上，后端来取（ADR-0039） */
public final class FakeOffice {

    public static final String SECRET = "test-office-secret-0123456789-0123456789";

    private static final tools.jackson.databind.json.JsonMapper JSON = tools.jackson.databind.json.JsonMapper.builder().build();
    private static final Map<String, byte[]> FILES = new ConcurrentHashMap<>();
    /** 有人开着的（true）、刚走的（false）；没有的就是没开过 */
    private static final Map<String, Boolean> SESSIONS = new ConcurrentHashMap<>();
    /** 转换出来的文件；转换时像真的一样来后端取内容，取到的放在 HANDED */
    public static volatile byte[] converted;
    public static volatile java.util.function.Function<String, String> fetcher;
    public static volatile String handed;
    private static final HttpServer SERVER = start();

    private FakeOffice() {
    }

    private static HttpServer start() {
        try {
            var server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
            server.createContext("/coauthoring/CommandService.ashx", exchange -> {
                var key = JSON.readTree(exchange.getRequestBody().readAllBytes()).path("key").asString();
                var open = SESSIONS.get(key);
                answer(exchange, open == null ? "{\"error\":1}" : "{\"error\":0,\"users\":[" + (open ? "\"x\"" : "") + "]}");
            });
            server.createContext("/converter", exchange -> {
                handed = fetcher.apply(JSON.readTree(exchange.getRequestBody().readAllBytes()).path("url").asString());
                put("/cache/files/data/conv/output.xlsx", converted);
                answer(exchange, "{\"endConvert\":true,\"fileUrl\":\"http://elsewhere.example/cache/files/data/conv/output.xlsx?x=1\"}");
            });
            server.createContext("/", exchange -> {
                var body = FILES.get(exchange.getRequestURI().getPath());
                exchange.sendResponseHeaders(body == null ? 404 : 200, body == null ? -1 : body.length);
                if (body != null) {
                    exchange.getResponseBody().write(body);
                }
                exchange.close();
            });
            server.start();
            return server;
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
    }

    private static void answer(com.sun.net.httpserver.HttpExchange exchange, String json) throws IOException {
        var body = json.getBytes(java.nio.charset.StandardCharsets.UTF_8);
        exchange.sendResponseHeaders(200, body.length);
        exchange.getResponseBody().write(body);
        exchange.close();
    }

    public static void session(String key, Boolean open) {
        if (open == null) {
            SESSIONS.remove(key);
        } else {
            SESSIONS.put(key, open);
        }
    }

    public static String url() {
        return "http://127.0.0.1:" + SERVER.getAddress().getPort();
    }

    public static void put(String path, byte[] content) {
        FILES.put(path, content);
    }
}
