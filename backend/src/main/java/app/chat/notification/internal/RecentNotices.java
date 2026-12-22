package app.chat.notification.internal;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.stereotype.Component;

/**
 * 每个人最近发出去的桌面版通知（WebSocket 的 {@code notification} 事件），给断线后重新连上的桌面版补弹。
 *
 * <p>为什么要：{@code notification} 事件只发给当时连着的设备，不排队。Windows 开了节能模式、电脑睡眠过、网络晃了一下时，
 * 桌面版的连接会断一会儿，这期间的通知就丢了，同事看到的就是「节能模式下通知没弹出来」。
 * 每条通知带一个号 {@code noticeId}（越来越大）；桌面版记着收到的最大号，重新连上后用
 * {@code GET /api/notifications/recent?after=号} 把这之后的拿回来补弹。
 *
 * <p>只放内存，不写库、不写日志（里面有消息开头一段，ADR-0011）：每人最多 {@value #MAX_PER_USER} 条，
 * {@link #KEEP} 之后丢掉；服务重启就没了（那时候所有连接也都断了，重连后照常补拉消息，只是不补弹）。
 * 号用毫秒时间起步，重启后的号比重启前的大，桌面版手里的旧号照样能用。在哪台设备上读到了哪条消息，到那条为止的通知就不再补弹；
 * 撤回了的消息由 NotificationController 给出去之前现查、去掉。
 */
@Component
class RecentNotices {

    static final int MAX_PER_USER = 20;
    static final Duration KEEP = Duration.ofMinutes(30);

    /** 一条记着的通知：号、哪条消息（日历、日报提醒为 null）、什么时候发的、发给桌面版的内容（不含号） */
    record Notice(long id, Source source, Instant at, Map<String, Object> data) {

        /** 发给桌面版、补拉时返回的样子：内容加上 noticeId */
        Map<String, Object> withId() {
            var copy = new LinkedHashMap<String, Object>(data);
            copy.put("noticeId", id);
            return copy;
        }
    }

    /** 通知说的是哪条消息：会话、消息 id、它在会话里的号 */
    record Source(UUID conversationId, UUID messageId, long seq) {
    }

    private final Clock clock;
    private final Map<UUID, Deque<Notice>> byUser = new ConcurrentHashMap<>();
    private long lastId;

    RecentNotices(Clock clock) {
        this.clock = clock;
    }

    /** 记下发给这个人的一条通知，返回带 noticeId 的内容（拿去发 WebSocket） */
    Map<String, Object> record(UUID userId, Source source, Map<String, Object> data) {
        var now = clock.instant();
        var notice = new Notice(nextId(now), source, now, Map.copyOf(withoutNulls(data)));
        var list = byUser.computeIfAbsent(userId, id -> new ArrayDeque<>());
        synchronized (list) {
            prune(list, now);
            list.addLast(notice);
            while (list.size() > MAX_PER_USER) {
                list.removeFirst();
            }
        }
        var sent = new LinkedHashMap<String, Object>(data);
        sent.put("noticeId", notice.id());
        return sent;
    }

    /** 号比 after 大、还没过期的通知，从旧到新 */
    List<Notice> after(UUID userId, long after) {
        var list = byUser.get(userId);
        if (list == null) {
            return List.of();
        }
        synchronized (list) {
            prune(list, clock.instant());
            return list.stream().filter(n -> n.id() > after).toList();
        }
    }

    /** 现在最大的号（桌面版刚连上时拿它当起点：之前的不用补弹） */
    synchronized long latest() {
        return lastId;
    }

    /** 这个人把会话读到了 seq（哪台设备都算）：到这条为止的通知不用再补弹，更新的还留着 */
    void read(UUID userId, UUID conversationId, long seq) {
        var list = byUser.get(userId);
        if (list == null) {
            return;
        }
        synchronized (list) {
            list.removeIf(n -> n.source() != null && conversationId.equals(n.source().conversationId())
                && n.source().seq() <= seq);
        }
    }

    private synchronized long nextId(Instant now) {
        lastId = Math.max(lastId + 1, now.toEpochMilli());
        return lastId;
    }

    private static void prune(Deque<Notice> list, Instant now) {
        var oldest = now.minus(KEEP);
        while (!list.isEmpty() && list.peekFirst().at().isBefore(oldest)) {
            list.removeFirst();
        }
    }

    /** Map.copyOf 不收 null（发消息的人没照片时 senderAvatarUrl 是 null） */
    private static Map<String, Object> withoutNulls(Map<String, Object> data) {
        var copy = new LinkedHashMap<String, Object>();
        data.forEach((key, value) -> {
            if (value != null) {
                copy.put(key, value);
            }
        });
        return copy;
    }
}
