package app.chat.identity.internal;

import app.chat.identity.internal.AiosProblem.AiosUnavailable;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.stereotype.Component;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * 去 AIOS 拿部门名单（ADR-0042）：GET /api/identity/department-feed，带密钥，只读。
 * 回来的只有集团、公司和部门的名字，没有员工。不跟着跳转走（免得把密钥带到别的地址）。
 */
@Component
@EnableConfigurationProperties(AiosProperties.class)
class AiosClient {

    /** AIOS 里的一个集团（type = group）或公司（company）和它在用的部门 */
    record Entity(String id, String type, String name, List<Department> departments) {
    }

    /** 部门；parentId 是上一级部门，最上面一级是空 */
    record Department(String id, String parentId, String name) {
    }

    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final Duration TIMEOUT = Duration.ofSeconds(10);
    /** 几百个部门也就几十 KB */
    private static final int MAX_BYTES = 2 * 1024 * 1024;
    private static final int MAX_ID = 64;

    private final AiosProperties props;
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(TIMEOUT)
        .followRedirects(HttpClient.Redirect.NEVER).build();

    AiosClient(AiosProperties props) {
        this.props = props;
    }

    /** 现在的名单；拿不到时抛 AiosUnavailable，写明是哪种原因。 */
    List<Entity> fetch() {
        if (!props.configured()) {
            throw new AiosUnavailable(AiosProblem.not_configured);
        }
        var request = HttpRequest.newBuilder(URI.create(props.url() + "/api/identity/department-feed"))
            .timeout(TIMEOUT)
            .header("Accept", "application/json")
            .header("User-Agent", "chat-server")
            .header("Authorization", "Bearer " + props.key())
            .GET()
            .build();
        // request 的 timeout 只管到响应头；正文也要在这段时间里收完
        var answer = http.sendAsync(request, HttpResponse.BodyHandlers.limiting(HttpResponse.BodyHandlers.ofByteArray(), MAX_BYTES));
        try {
            var response = answer.get(TIMEOUT.toSeconds() * 2, TimeUnit.SECONDS);
            return switch (response.statusCode()) {
                case 200 -> parse(response.body());
                case 401, 403 -> throw new AiosUnavailable(AiosProblem.key_rejected);
                case 404 -> throw new AiosUnavailable(AiosProblem.not_ready);
                default -> throw new AiosUnavailable(AiosProblem.unreachable);
            };
        } catch (InterruptedException e) {
            answer.cancel(true);
            Thread.currentThread().interrupt();
            throw new AiosUnavailable(AiosProblem.unreachable);
        } catch (java.util.concurrent.ExecutionException | TimeoutException e) {
            answer.cancel(true);
            throw new AiosUnavailable(AiosProblem.unreachable);
        }
    }

    /** 有一处不对就整份不要：少了一个部门会被当成「AIOS 删了」。 */
    static List<Entity> parse(byte[] body) {
        try {
            var entities = new ArrayList<Entity>();
            for (var entity : array(JSON.readTree(body), "entities")) {
                var departments = new ArrayList<Department>();
                for (var department : array(entity, "departments")) {
                    var parent = department.path("parentId");
                    departments.add(new Department(text(department, "id", MAX_ID), parent.isString() ? parent.asString() : null,
                        text(department, "name", Integer.MAX_VALUE)));
                }
                entities.add(new Entity(text(entity, "id", MAX_ID), text(entity, "type", MAX_ID),
                    text(entity, "name", Integer.MAX_VALUE), List.copyOf(departments)));
            }
            return entities;
        } catch (JacksonException e) {
            throw new AiosUnavailable(AiosProblem.bad_answer);
        }
    }

    private static JsonNode array(JsonNode node, String field) {
        var value = node.path(field);
        if (!value.isArray()) {
            throw new AiosUnavailable(AiosProblem.bad_answer);
        }
        return value;
    }

    private static String text(JsonNode node, String field, int max) {
        var value = node.path(field);
        if (!value.isString() || value.asString().isBlank() || value.asString().length() > max) {
            throw new AiosUnavailable(AiosProblem.bad_answer);
        }
        return value.asString();
    }
}
