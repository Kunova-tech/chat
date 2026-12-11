package app.chat.support;

import java.net.CookieManager;
import java.net.CookiePolicy;
import java.net.HttpCookie;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * 像浏览器一样调接口：自己保存 Cookie，写请求自动带上 X-XSRF-TOKEN。
 * 每个 ApiClient 相当于一台独立的设备。
 */
public class ApiClient {

    private static final JsonMapper JSON = JsonMapper.builder().build();

    private final String base;
    private final CookieManager cookies = new CookieManager(null, CookiePolicy.ACCEPT_ALL);
    private final HttpClient http;

    public ApiClient(int port) {
        this.base = "http://localhost:" + port;
        this.http = HttpClient.newBuilder().cookieHandler(cookies).build();
    }

    public record Response(int status, String body, HttpResponse<String> raw) {

        public JsonNode json() {
            return JSON.readTree(body);
        }

        public String code() {
            return json().path("code").asString();
        }
    }

    public Response get(String path) {
        return send("GET", path, null);
    }

    public Response post(String path, Object body) {
        return send("POST", path, body);
    }

    public Response patch(String path, Object body) {
        return send("PATCH", path, body);
    }

    public Response put(String path, Object body) {
        return send("PUT", path, body);
    }

    public Response delete(String path) {
        return send("DELETE", path, null);
    }

    /** 像浏览器的 FormData 一样上传一个文件（multipart，字段名 file） */
    public Response upload(String path, String fileName, String contentType, byte[] content) {
        return upload("POST", path, fileName, contentType, content);
    }

    /** 同上，但可以指定请求方法（比如换头像用 PUT） */
    public Response upload(String method, String path, String fileName, String contentType, byte[] content) {
        try {
            if (cookie("XSRF-TOKEN") == null) {
                get("/api/auth/csrf");
            }
            var boundary = "----chat" + java.util.UUID.randomUUID().toString().replace("-", "");
            var head = ("--" + boundary + "\r\n"
                + "Content-Disposition: form-data; name=\"file\"; filename=\"" + fileName + "\"\r\n"
                + "Content-Type: " + contentType + "\r\n\r\n").getBytes(java.nio.charset.StandardCharsets.UTF_8);
            var tail = ("\r\n--" + boundary + "--\r\n").getBytes(java.nio.charset.StandardCharsets.UTF_8);
            var body = new java.io.ByteArrayOutputStream(head.length + content.length + tail.length);
            body.writeBytes(head);
            body.writeBytes(content);
            body.writeBytes(tail);
            var request = HttpRequest.newBuilder(URI.create(base + path))
                .header("Content-Type", "multipart/form-data; boundary=" + boundary)
                .header("X-XSRF-TOKEN", cookie("XSRF-TOKEN"))
                .method(method, HttpRequest.BodyPublishers.ofByteArray(body.toByteArray()))
                .build();
            var response = http.send(request, HttpResponse.BodyHandlers.ofString());
            return new Response(response.statusCode(), response.body(), response);
        } catch (Exception e) {
            throw new RuntimeException(e);
        }
    }

    /** 发原始字节（分片上传的一块，application/octet-stream） */
    public Response putBytes(String path, byte[] content) {
        try {
            if (cookie("XSRF-TOKEN") == null) {
                get("/api/auth/csrf");
            }
            var request = HttpRequest.newBuilder(URI.create(base + path))
                .header("Content-Type", "application/octet-stream")
                .header("X-XSRF-TOKEN", cookie("XSRF-TOKEN"))
                .PUT(HttpRequest.BodyPublishers.ofByteArray(content))
                .build();
            var response = http.send(request, HttpResponse.BodyHandlers.ofString());
            return new Response(response.statusCode(), response.body(), response);
        } catch (Exception e) {
            throw new RuntimeException(e);
        }
    }

    /** 下载文件，拿到原始字节和响应头 */
    public HttpResponse<byte[]> download(String path) {
        return download(path, null);
    }

    /** 只下载一段（Range: bytes=...），range 为 null 时下载整个文件 */
    public HttpResponse<byte[]> download(String path, String range) {
        try {
            var request = HttpRequest.newBuilder(URI.create(base + path)).GET();
            if (range != null) {
                request.header("Range", range);
            }
            return http.send(request.build(), HttpResponse.BodyHandlers.ofByteArray());
        } catch (Exception e) {
            throw new RuntimeException(e);
        }
    }

    /** 不带 CSRF 请求头发写请求，用来测 CSRF 防护。 */
    public Response postWithoutCsrf(String path, Object body) {
        return send("POST", path, body, false);
    }

    public String cookie(String name) {
        return cookies.getCookieStore().getCookies().stream()
            .filter(c -> c.getName().equals(name)).map(HttpCookie::getValue).findFirst().orElse(null);
    }

    public HttpCookie cookieObject(String name) {
        return cookies.getCookieStore().getCookies().stream()
            .filter(c -> c.getName().equals(name)).findFirst().orElse(null);
    }

    private Response send(String method, String path, Object body) {
        return send(method, path, body, true);
    }

    private Response send(String method, String path, Object body, boolean withCsrf) {
        try {
            if (withCsrf && !method.equals("GET") && cookie("XSRF-TOKEN") == null) {
                get("/api/auth/csrf");
            }
            var builder = HttpRequest.newBuilder(URI.create(base + path))
                .header("Content-Type", "application/json")
                .method(method, body == null
                    ? HttpRequest.BodyPublishers.noBody()
                    : HttpRequest.BodyPublishers.ofString(JSON.writeValueAsString(body)));
            var token = cookie("XSRF-TOKEN");
            if (withCsrf && token != null) {
                builder.header("X-XSRF-TOKEN", token);
            }
            var response = http.send(builder.build(), HttpResponse.BodyHandlers.ofString());
            return new Response(response.statusCode(), response.body(), response);
        } catch (Exception e) {
            throw new RuntimeException(e);
        }
    }
}
