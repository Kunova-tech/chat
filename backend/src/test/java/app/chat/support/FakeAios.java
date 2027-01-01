package app.chat.support;

import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import tools.jackson.databind.json.JsonMapper;

/** 假的 AIOS：测试定好有哪些商户、集团和部门，后端来拿名单（ADR-0042）。密钥不对回 401，和真的一样。 */
public final class FakeAios {

    public static final String KEY = "test-aios-key-0123456789-0123456789";

    /** 「工作」用的另一把（ADR-0044） */
    public static final String WORK_KEY = "test-work-key-0123456789-0123456789";

    /** 后端替谁问了什么；person 是空的是后台自己问的 */
    public record Asked(String method, String path, String person, String body) {
    }

    /** company 是集团下面哪一家公司的部门，集团自己的是空 */
    public record Department(String id, String parentId, String name, String company) {
    }

    /** work：「工作」答不答这个商户 */
    public record Merchant(String id, String name, String status, boolean work) {
    }

    private record Entity(Merchant merchant, String id, String type, String name, List<String> companies, List<Department> departments) {
    }

    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static volatile List<Entity> entities = List.of();
    /** 不是 200 时只回这个状态；body 不是空时原样回它 */
    private static volatile int status = 200;
    private static volatile String body;
    /** 「工作」那边每个地址回什么（"GET /feed" → 状态和正文） */
    private static final java.util.Map<String, java.util.Map.Entry<Integer, String>> WORK = new java.util.concurrent.ConcurrentHashMap<>();
    /** 后端拿过哪些名单："/merchants"、"/entities/…" */
    private static final List<String> LISTS = new java.util.concurrent.CopyOnWriteArrayList<>();
    private static final List<Asked> ASKED = new java.util.concurrent.CopyOnWriteArrayList<>();
    private static final HttpServer SERVER = start();

    private FakeAios() {
    }

    private static HttpServer start() {
        try {
            var server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
            server.createContext("/api/identity/department-feed", exchange -> {
                var allowed = ("Bearer " + KEY).equals(exchange.getRequestHeaders().getFirst("Authorization"));
                var path = exchange.getRequestURI().getPath().substring("/api/identity/department-feed".length());
                LISTS.add(path);
                var list = list(path);
                int code = !allowed ? 401 : status == 200 && list == null ? 404 : status;
                var answer = body != null ? body : JSON.writeValueAsString(list);
                var bytes = code == 200 ? answer.getBytes(StandardCharsets.UTF_8) : new byte[0];
                exchange.getResponseHeaders().add("Content-Type", "application/json");
                exchange.sendResponseHeaders(code, bytes.length == 0 ? -1 : bytes.length);
                if (bytes.length > 0) {
                    exchange.getResponseBody().write(bytes);
                }
                exchange.close();
            });
            server.createContext("/api/identity/work-chat", exchange -> {
                var path = exchange.getRequestURI().getRawPath().substring("/api/identity/work-chat".length());
                var query = exchange.getRequestURI().getRawQuery();
                ASKED.add(new Asked(exchange.getRequestMethod(), query == null ? path : path + "?" + query,
                    exchange.getRequestHeaders().getFirst("X-Work-Person"),
                    new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8)));
                var allowed = ("Bearer " + WORK_KEY).equals(exchange.getRequestHeaders().getFirst("Authorization"));
                var answer = allowed ? WORK.getOrDefault(exchange.getRequestMethod() + " " + path, java.util.Map.entry(404, "{}"))
                    : java.util.Map.entry(401, "{\"message\":\"work.chatKey\"}");
                var bytes = answer.getValue().getBytes(StandardCharsets.UTF_8);
                exchange.sendResponseHeaders(answer.getKey(), bytes.length == 0 ? -1 : bytes.length);
                exchange.getResponseBody().write(bytes);
                exchange.close();
            });
            server.start();
            return server;
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
    }

    private static Object list(String path) {
        if (path.equals("/merchants")) {
            var merchants = new java.util.LinkedHashMap<String, java.util.Map<String, Object>>();
            for (var e : entities) {
                var m = merchants.computeIfAbsent(e.merchant().id(), id -> new java.util.LinkedHashMap<>(java.util.Map.of("id", id,
                    "name", e.merchant().name(), "status", e.merchant().status(), "entities", new ArrayList<>())));
                @SuppressWarnings("unchecked")
                var list = (List<Object>) m.get("entities");
                list.add(java.util.Map.of("id", e.id(), "type", e.type(), "name", e.name(), "companies", e.companies(),
                    "departments", e.departments().size()));
            }
            return java.util.Map.of("merchants", merchants.values());
        }
        if (!path.startsWith("/entities/")) {
            return null;
        }
        var answer = new java.util.HashMap<String, Object>();
        answer.put("entity", entities.stream().filter(e -> path.equals("/entities/" + e.id())).findFirst().orElse(null));
        return answer;
    }

    public static String url() {
        return "http://127.0.0.1:" + SERVER.getAddress().getPort();
    }

    public static void reset() {
        entities = List.of();
        status = 200;
        body = null;
        WORK.clear();
        LISTS.clear();
        ASKED.clear();
    }

    /** 「工作」：这样问的时候回这个。 */
    public static void work(String methodAndPath, int code, Object answer) {
        WORK.put(methodAndPath, java.util.Map.entry(code, answer == null ? "" : JSON.writeValueAsString(answer)));
    }

    public static List<Asked> asked() {
        return List.copyOf(ASKED);
    }

    /** 这个集团现在有这些部门（换掉以前的；别的集团不动）。商户就叫集团的名字，在用，「工作」也答它。 */
    public static void departments(String entityId, String name, Department... departments) {
        group(new Merchant("merchant-of-" + entityId, name, "active", true), entityId, name, List.of(), departments);
    }

    /** 某个商户的一个集团，下面有这几家公司。 */
    public static void group(Merchant merchant, String entityId, String name, List<String> companies, Department... departments) {
        put(new Entity(merchant, entityId, "group", name, companies, List.of(departments)));
    }

    /** 某个商户的一家不属于集团的公司。 */
    public static void company(Merchant merchant, String entityId, String name, Department... departments) {
        put(new Entity(merchant, entityId, "company", name, List.of(), List.of(departments)));
    }

    private static void put(Entity entity) {
        var next = new ArrayList<>(entities.stream().filter(e -> !e.id().equals(entity.id())).toList());
        next.add(entity);
        entities = List.copyOf(next);
    }

    public static void remove(String entityId) {
        entities = entities.stream().filter(e -> !e.id().equals(entityId)).toList();
    }

    public static List<String> lists() {
        return List.copyOf(LISTS);
    }

    public static void forgetLists() {
        LISTS.clear();
    }

    public static void answers(int code) {
        status = code;
    }

    public static void answers(String text) {
        body = text;
    }
}
