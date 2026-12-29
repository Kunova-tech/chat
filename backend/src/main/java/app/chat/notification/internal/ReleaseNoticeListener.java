package app.chat.notification.internal;

import app.chat.identity.ReleaseEvents.Changed;
import app.chat.identity.ReleaseEvents.Published;
import app.chat.identity.ReleaseLookup;
import app.chat.identity.UserDirectory;
import app.chat.realtime.EventPusher;
import app.chat.realtime.RealtimeEvent;
import jakarta.annotation.PreDestroy;
import java.time.Clock;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import org.springframework.transaction.event.TransactionalEventListener;

/**
 * 发布了一版更新内容：每个人（包括发布的人）弹一条通知，和日历提醒走同样的三条路，同样遵守免打扰、跳过停用的账号。
 * 免打扰的人不补弹，铃铛里那一条照样在。点通知打开更新内容的那一版。改发布过的字不再通知。
 * 有变化（发布、改字、删除、自己读了）时推 releases.changed，开着的页面重新拉铃铛里的列表。
 */
@Component
class ReleaseNoticeListener {

    private static final Logger log = LoggerFactory.getLogger(ReleaseNoticeListener.class);

    /** 又发布一版时替换上一版没点掉的通知 */
    private static final String TAG = "release";

    private final NotificationRepository repository;
    private final UserDirectory users;
    private final ReleaseLookup releases;
    private final DirectNotices notices;
    private final EventPusher pusher;
    private final Clock clock;
    private final ExecutorService executor = Executors.newVirtualThreadPerTaskExecutor();

    ReleaseNoticeListener(NotificationRepository repository, UserDirectory users, ReleaseLookup releases,
                          DirectNotices notices, EventPusher pusher, Clock clock) {
        this.repository = repository;
        this.users = users;
        this.releases = releases;
        this.notices = notices;
        this.pusher = pusher;
        this.clock = clock;
    }

    @TransactionalEventListener(fallbackExecution = true)
    void on(Published event) {
        executor.execute(() -> {
            try {
                deliver(event);
            } catch (RuntimeException e) {
                log.error("Release notice for {} failed", event.releaseId(), e);
            }
        });
    }

    @TransactionalEventListener(fallbackExecution = true)
    void on(Changed event) {
        pusher.push(event.recipientIds(), RealtimeEvent.of("releases.changed", null, null, Map.of()));
    }

    @PreDestroy
    void stop() {
        executor.close();
    }

    void deliver(Published event) {
        var release = releases.briefs(Set.of(event.releaseId())).get(event.releaseId());
        var wanted = new HashSet<UUID>(users.activeAmong(event.recipientIds()));
        if (release == null || wanted.isEmpty()) {
            return;
        }
        var now = clock.instant();
        var quiet = repository.quietHours(wanted);
        wanted.removeIf(userId -> quiet.getOrDefault(userId, QuietHours.DEFAULT).quietAt(now));
        if (wanted.isEmpty()) {
            return;
        }
        var names = users.findAll(wanted);
        var sounds = repository.sounds(wanted);
        var payloads = new LinkedHashMap<UUID, Map<String, Object>>();
        for (var userId : wanted) {
            var recipient = names.get(userId);
            boolean english = recipient != null && recipient.locale() != null && recipient.locale().startsWith("en");
            var payload = payload(release, english);
            payload.put("sound", sounds.getOrDefault(userId, Sounds.DEFAULT).message());
            payloads.put(userId, payload);
        }
        notices.send(payloads, TAG, TAG);
    }

    /** 标题「Chat 更新到 1.2.0」；正文是这一篇的标题（英文没写就用中文的）。 */
    static Map<String, Object> payload(ReleaseLookup.Brief release, boolean english) {
        var body = new LinkedHashMap<String, Object>();
        body.put("title", english ? "Chat updated to " + release.version() : "Chat 更新到 " + release.version());
        body.put("body", english && release.titleEn() != null ? release.titleEn() : release.title());
        body.put("url", "/updates?v=" + release.id());
        body.put("tag", TAG);
        return body;
    }
}
