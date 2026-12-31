package app.chat.work.internal;

import app.chat.shared.web.ApiException;
import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpRequest.BodyPublisher;
import java.net.http.HttpRequest.BodyPublishers;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.regex.Pattern;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * 打电话给 AIOS 的 /api/identity/work-chat（ADR-0044）：带密钥，个人的事再带上这个人的邮箱，AIOS 按他自己的权限办。
 * 不跟着跳转走（免得把密钥带到别的地址）。日志只记状态码，不记内容和邮箱（ADR-0011）。
 */
@Component
@EnableConfigurationProperties(WorkProperties.class)
class AiosWork {

    private static final Logger log = LoggerFactory.getLogger(AiosWork.class);
    static final JsonMapper JSON = JsonMapper.builder().build();
    private static final Duration TIMEOUT = Duration.ofSeconds(15);
    /** 传附件：50 MB 在慢的网络上要几分钟 */
    private static final Duration FILE_TIMEOUT = Duration.ofMinutes(10);
    private static final Pattern REASON = Pattern.compile("work\\.([a-zA-Z]{1,40})");

    record Download(InputStream content, long size, String disposition) {
    }

    private final WorkProperties props;
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10))
        .followRedirects(HttpClient.Redirect.NEVER).build();

    AiosWork(WorkProperties props) {
        this.props = props;
    }

    boolean configured() {
        return props.configured();
    }

    /** person 是空的时候是后台自己问的（变化、名单、早上的提醒）。没有正文的回答是空的 JSON 对象。 */
    JsonNode call(String person, String method, String path, byte[] body) {
        var publisher = body == null ? BodyPublishers.noBody() : BodyPublishers.ofByteArray(body);
        try (var in = send(person, method, path, publisher, "application/json", TIMEOUT).body()) {
            var bytes = in.readAllBytes();
            return bytes.length == 0 ? JSON.createObjectNode() : JSON.readTree(bytes);
        } catch (IOException | JacksonException e) {
            throw unavailable();
        }
    }

    JsonNode upload(String person, String path, InputStream content) {
        try (var in = send(person, "POST", path, BodyPublishers.ofInputStream(() -> content), "application/octet-stream", FILE_TIMEOUT).body()) {
            return JSON.readTree(in.readAllBytes());
        } catch (IOException | JacksonException e) {
            throw unavailable();
        }
    }

    Download download(String person, String path) {
        var answer = send(person, "GET", path, BodyPublishers.noBody(), null, FILE_TIMEOUT);
        return new Download(answer.body(), answer.headers().firstValueAsLong("Content-Length").orElse(-1),
            answer.headers().firstValue("Content-Disposition").orElse("attachment"));
    }

    private HttpResponse<InputStream> send(String person, String method, String path, BodyPublisher body, String type, Duration timeout) {
        if (!props.configured()) {
            throw unavailable();
        }
        var request = HttpRequest.newBuilder(URI.create(props.url() + "/api/identity/work-chat" + path)).timeout(timeout)
            .header("Accept", "application/json")
            .header("User-Agent", "chat-server")
            .header("Authorization", "Bearer " + props.key())
            .method(method, body);
        if (person != null) {
            request.header("X-Work-Person", person);
        }
        if (type != null) {
            request.header("Content-Type", type);
        }
        HttpResponse<InputStream> answer;
        try {
            answer = http.send(request.build(), HttpResponse.BodyHandlers.ofInputStream());
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw unavailable();
        } catch (IOException | IllegalArgumentException e) {
            // IllegalArgumentException：邮箱里有不能放进请求头的字符，AIOS 那边也不会有这个人
            throw unavailable();
        }
        if (answer.statusCode() / 100 == 2) {
            return answer;
        }
        throw refused(answer);
    }

    /** AIOS 说不行：把原因换成 chat 的错误码（work.duePast → work_due_past）。AIOS 的 401 不能原样给页面，那会让人被登出。 */
    private ApiException refused(HttpResponse<InputStream> answer) {
        int status = answer.statusCode();
        String reason = "";
        try (var in = answer.body()) {
            var matcher = REASON.matcher(JSON.readTree(in.readNBytes(4096)).path("message").asString(""));
            reason = matcher.matches() ? matcher.group(1) : "";
        } catch (IOException | JacksonException e) {
            // 不是 AIOS 的回答（中间的代理之类），下面按状态码处理
        }
        if (reason.isEmpty() || reason.startsWith("chat") || status >= 500) {
            log.warn("work.aios_refused status={} reason={}", status, reason);
            return unavailable();
        }
        var to = switch (status) {
            case 400, 403, 404, 409, 413 -> HttpStatus.valueOf(status);
            default -> HttpStatus.BAD_REQUEST;
        };
        return new ApiException(to, "work_" + reason.replaceAll("([A-Z])", "_$1").toLowerCase(), "AIOS refused: " + reason);
    }

    static ApiException unavailable() {
        return new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "work_unavailable", "AIOS cannot be reached");
    }

    static String encode(String value) {
        return URLEncoder.encode(value, StandardCharsets.UTF_8).replace("+", "%20");
    }
}
