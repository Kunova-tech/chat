package app.chat.support;

import app.chat.notification.internal.NativePushSender;
import app.chat.notification.internal.PushGateway.Outcome;
import java.time.Duration;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;

/** 代替真的 FCM / 华为推送：记下发了什么。token 里带 gone 的模拟失效的设备 */
public class RecordingNativePushSender implements NativePushSender {

    public record Sent(String provider, String token, NativePush push) {
    }

    private final List<Sent> sent = new CopyOnWriteArrayList<>();

    @Override
    public Outcome send(Device device, NativePush push) {
        if (device.token().contains("gone")) {
            return Outcome.GONE;
        }
        sent.add(new Sent(device.provider(), device.token(), push));
        return Outcome.SENT;
    }

    public List<Sent> to(String token) {
        return sent.stream().filter(s -> s.token().equals(token)).toList();
    }

    /** 推送是在后台线程发的：最多等 5 秒，等到这个 token 收到第 count 条 */
    public List<Sent> await(String token, int count) {
        long deadline = System.nanoTime() + Duration.ofSeconds(5).toNanos();
        while (System.nanoTime() < deadline) {
            var list = to(token);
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
        throw new AssertionError("Expected " + count + " native push(es) to " + token + " but got " + to(token).size());
    }
}
