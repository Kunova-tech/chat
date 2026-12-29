package app.chat.file.internal;

import app.chat.shared.web.ApiException;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.time.Duration;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** 后端主动找文档服务器：取它做好的文件、问一份文件有没有人开着、把断网时改的内容转成文件（ADR-0039、ADR-0040） */
@Component
class OfficeServer {

    private static final JsonMapper JSON = JsonMapper.builder().build();

    /** 这一场：没有；还有人；都走了（可能还没存好） */
    enum Session { NONE, OPEN, EMPTY }

    private final OfficeProperties props;
    private final OfficeTokens tokens;
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build();

    OfficeServer(OfficeProperties props, OfficeTokens tokens) {
        this.props = props;
        this.tokens = tokens;
    }

    Session session(String key) {
        try {
            var answer = ask("/coauthoring/CommandService.ashx", Map.of("c", "info", "key", key), Duration.ofSeconds(10));
            return switch (answer.path("error").asInt(-1)) {
                case 0 -> answer.path("users").isEmpty() ? Session.EMPTY : Session.OPEN;
                case 1 -> Session.NONE;
                default -> throw new IOException("info " + answer.path("error").asInt(-1));
            };
        } catch (IOException e) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "editing_unavailable", "Editing isn't available right now");
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "editing_unavailable", "Editing isn't available right now");
        }
    }

    /** 它凭地址里的签名来取 id 那份内容，转好了我们再取回来 */
    void convert(UUID id, String extension, Path target) throws IOException, InterruptedException {
        var link = tokens.sign(Map.of("use", "offline", "id", id.toString(), "exp", Instant.now().plusSeconds(300).getEpochSecond()));
        var answer = ask("/converter", Map.of("async", false, "filetype", "bin", "outputtype", extension, "key", "offline-" + id,
            "title", "offline." + extension, "url", props.callbackUrl() + "/api/office/file?token=" + link), Duration.ofSeconds(120));
        var made = answer.path("fileUrl").asString("");
        if (made.isEmpty()) {
            throw new IOException("convert " + answer.path("error").asInt(0));
        }
        fetch(made, target);
    }

    private JsonNode ask(String path, Map<String, Object> what, Duration patience) throws IOException, InterruptedException {
        var body = new LinkedHashMap<String, Object>(what);
        body.put("token", tokens.sign(what));
        var response = http.send(HttpRequest.newBuilder(URI.create(props.apiUrl() + path)).timeout(patience)
            .header("Content-Type", "application/json").header("Accept", "application/json")
            .POST(HttpRequest.BodyPublishers.ofByteArray(JSON.writeValueAsBytes(body))).build(), HttpResponse.BodyHandlers.ofString());
        if (response.statusCode() != 200) {
            throw new IOException("status " + response.statusCode());
        }
        try {
            return JSON.readTree(response.body());
        } catch (RuntimeException e) {
            throw new IOException("not json");
        }
    }

    /** 只到我们自己的文档服务器取（用它给的路径，不用它给的主机名），不跟着跳转 */
    void fetch(String url, Path target) throws IOException, InterruptedException {
        var from = URI.create(url);
        var path = from.getRawPath();
        if (path == null || !path.startsWith("/cache/files/") || path.contains("..")) {
            throw new IOException("unexpected path");
        }
        var request = HttpRequest.newBuilder(URI.create(props.apiUrl() + path
                + (from.getRawQuery() == null ? "" : "?" + from.getRawQuery())))
            .timeout(Duration.ofSeconds(60)).GET().build();
        var response = http.send(request, HttpResponse.BodyHandlers.ofInputStream());
        try (var in = response.body(); var out = Files.newOutputStream(target, StandardOpenOption.TRUNCATE_EXISTING)) {
            if (response.statusCode() != 200) {
                throw new IOException("status " + response.statusCode());
            }
            var head = in.readNBytes(4);
            // Office 文件是 zip，PDF 以 %PDF 开头；别的（比如一页报错）不能当成新的一版
            if (head.length < 4 || !(head[0] == 'P' && head[1] == 'K' || head[0] == '%' && head[1] == 'P')) {
                throw new IOException("not a document");
            }
            out.write(head);
            long left = DocumentPreviews.MAX_PDF_BYTES - head.length;
            var buffer = new byte[64 * 1024];
            for (int n; (n = in.read(buffer)) > 0; ) {
                left -= n;
                if (left < 0) {
                    throw new IOException("too large");
                }
                out.write(buffer, 0, n);
            }
        }
    }
}
