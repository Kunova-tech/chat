package app.chat.support;

import app.chat.notification.internal.PushGateway;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * 测试里代替真的推送服务：记下发给哪个推送地址、内容是什么。
 * 地址里带 "gone" 的当作已经失效的订阅（推送服务返回 410）。
 */
public class RecordingPushGateway implements PushGateway {

    private static final JsonMapper JSON = JsonMapper.builder().build();

    public record Sent(String endpoint, JsonNode payload, String topic, boolean urgent) {
    }

    private final List<Sent> sent = new CopyOnWriteArrayList<>();

    @Override
    public Outcome send(Target target, Push push) {
        if (target.endpoint().contains("gone")) {
            return Outcome.GONE;
        }
        sent.add(new Sent(target.endpoint(), JSON.readTree(new String(push.payload(), StandardCharsets.UTF_8)),
            push.topic(), push.urgent()));
        return Outcome.SENT;
    }

    public List<Sent> to(String endpoint) {
        return sent.stream().filter(s -> s.endpoint().equals(endpoint)).toList();
    }

    /** 推送是在后台线程发的：最多等 5 秒，等到这个地址收到第 count 条 */
    public List<Sent> await(String endpoint, int count) {
        long deadline = System.nanoTime() + Duration.ofSeconds(5).toNanos();
        while (System.nanoTime() < deadline) {
            var list = to(endpoint);
            if (list.size() >= count) {
                return list;
            }
            try {
                Thread.sleep(20);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                break;
            }
        }
        throw new AssertionError("Expected " + count + " push(es) to " + endpoint + " but got " + to(endpoint).size());
    }
}
