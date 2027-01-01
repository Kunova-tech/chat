package app.chat.identity.internal;

import app.chat.identity.internal.AiosProblem.AiosUnavailable;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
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
 * 去 AIOS 拿组织架构（ADR-0042），带密钥，只读。回来的只有商户、集团、公司和部门的名字，没有员工。
 * 部门一次只拿一个集团（或公司）的：别的商户的部门不会到 chat 来。所有商户的名字只给超级管理员的「所有公司」页用。
 * 不跟着跳转走（免得把密钥带到别的地址）。
 */
@Component
@EnableConfigurationProperties(AiosProperties.class)
class AiosClient {

    /** 一个商户。status：pending 老板还没激活账号、active、disabled 停用了 */
    record Merchant(String id, String name, String status, List<Choice> entities) {
    }

    /** 能开 chat 的一个集团（group，companies 是下面几家公司的名字）或者不属于集团的公司（company）；departments 是部门数 */
    record Choice(String id, String type, String name, List<String> companies, int departments) {
    }

    /** 一个集团（连同下面的公司）或一家公司，和它在用的部门 */
    record Entity(String id, String type, String name, Owner merchant, List<Department> departments) {

        /**
         * 能不能给它开 chat：商户在用。还是 pending 但部门已经建了的也算：AIOS 最早的那个商户没走过激活，
         * 一直是 pending。前端 platform/aiosGroups.ts 的 canOpen 同一条规则，两边一起改。
         */
        boolean inUse() {
            return merchant.active() || (!merchant.disabled() && !departments.isEmpty());
        }
    }

    /** 它是哪个商户的。work：「工作」答不答这个商户 */
    record Owner(String id, String name, String status, boolean work) {

        boolean active() {
            return "active".equals(status);
        }

        boolean disabled() {
            return "disabled".equals(status);
        }
    }

    /** 部门；parentId 是上一级部门，最上面一级是空；company 是集团下面哪一家公司的，集团（公司）自己的是空 */
    record Department(String id, String parentId, String name, String company) {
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

    /** 所有商户和它们的集团、公司；拿不到时抛 AiosUnavailable，写明是哪种原因。 */
    List<Merchant> merchants() {
        return parseMerchants(get("/merchants"));
    }

    /** 这一个集团或公司现在的部门。AIOS 里没有它了：entity_missing。 */
    Entity entity(String id) {
        var entity = parseEntity(get("/entities/" + URLEncoder.encode(id, StandardCharsets.UTF_8)));
        if (!entity.id().equals(id)) {
            throw new AiosUnavailable(AiosProblem.bad_answer);
        }
        return entity;
    }

    private byte[] get(String path) {
        if (!props.configured()) {
            throw new AiosUnavailable(AiosProblem.not_configured, true);
        }
        var request = HttpRequest.newBuilder(URI.create(props.url() + "/api/identity/department-feed" + path))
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
                case 200 -> response.body();
                case 401, 403 -> throw new AiosUnavailable(AiosProblem.key_rejected, true);
                case 404 -> throw new AiosUnavailable(AiosProblem.not_ready, true);
                default -> throw new AiosUnavailable(AiosProblem.unreachable);
            };
        } catch (InterruptedException e) {
            answer.cancel(true);
            Thread.currentThread().interrupt();
            throw new AiosUnavailable(AiosProblem.unreachable, true);
        } catch (java.util.concurrent.ExecutionException | TimeoutException e) {
            answer.cancel(true);
            throw new AiosUnavailable(AiosProblem.unreachable, true);
        }
    }

    static List<Merchant> parseMerchants(byte[] body) {
        try {
            var merchants = new ArrayList<Merchant>();
            for (var merchant : array(JSON.readTree(body), "merchants")) {
                var entities = new ArrayList<Choice>();
                for (var entity : array(merchant, "entities")) {
                    var companies = new ArrayList<String>();
                    array(entity, "companies").forEach(name -> companies.add(name.asString("")));
                    entities.add(new Choice(text(entity, "id", MAX_ID), text(entity, "type", 16), text(entity, "name", Integer.MAX_VALUE),
                        List.copyOf(companies), entity.path("departments").asInt(0)));
                }
                merchants.add(new Merchant(text(merchant, "id", MAX_ID), text(merchant, "name", Integer.MAX_VALUE),
                    text(merchant, "status", MAX_ID), List.copyOf(entities)));
            }
            return merchants;
        } catch (JacksonException e) {
            throw new AiosUnavailable(AiosProblem.bad_answer);
        }
    }

    /** 有一处不对就整份不要：少了一个部门会被当成「AIOS 删了」。 */
    static Entity parseEntity(byte[] body) {
        try {
            var entity = JSON.readTree(body).path("entity");
            if (entity.isNull()) {
                throw new AiosUnavailable(AiosProblem.entity_missing);
            }
            var merchant = entity.path("merchant");
            var departments = new ArrayList<Department>();
            for (var department : array(entity, "departments")) {
                departments.add(new Department(text(department, "id", MAX_ID), optional(department, "parentId"),
                    text(department, "name", Integer.MAX_VALUE), optional(department, "company")));
            }
            return new Entity(text(entity, "id", MAX_ID), text(entity, "type", 16), text(entity, "name", Integer.MAX_VALUE),
                new Owner(text(merchant, "id", MAX_ID), text(merchant, "name", Integer.MAX_VALUE), text(merchant, "status", MAX_ID),
                    merchant.path("work").asBoolean(false)),
                List.copyOf(departments));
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

    private static String optional(JsonNode node, String field) {
        var value = node.path(field);
        return value.isString() && !value.asString().isBlank() ? value.asString() : null;
    }
}
