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

    private static final Map<String, byte[]> FILES = new ConcurrentHashMap<>();
    private static final HttpServer SERVER = start();

    private FakeOffice() {
    }

    private static HttpServer start() {
        try {
            var server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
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

    public static String url() {
        return "http://127.0.0.1:" + SERVER.getAddress().getPort();
    }

    public static void put(String path, byte[] content) {
        FILES.put(path, content);
    }
}
