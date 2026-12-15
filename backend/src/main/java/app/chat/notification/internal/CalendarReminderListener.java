package app.chat.notification.internal;

import app.chat.calendar.CalendarEvents.ReminderDue;
import app.chat.identity.UserDirectory;
import app.chat.identity.UserSummary;
import app.chat.realtime.EventPusher;
import app.chat.realtime.RealtimeEvent;
import jakarta.annotation.PreDestroy;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import org.springframework.transaction.event.TransactionalEventListener;
import tools.jackson.databind.json.JsonMapper;

/**
 * 日历提醒到点了：和新消息的通知走同样的三条路（浏览器推送、安卓推送、桌面版的 WebSocket notification 事件），
 * 同样遵守免打扰（日历提醒也算打扰）、跳过停用的账号。点通知打开 /calendar?event=事件 id。
 * 标题是事件标题，正文是「N 分钟后开始」，按收件人的语言写。内容只进推送，不写日志（ADR-0011）。
 */
@Component
class CalendarReminderListener {

    private static final Logger log = LoggerFactory.getLogger(CalendarReminderListener.class);
    private static final JsonMapper JSON = JsonMapper.builder().build();

    private final NotificationRepository repository;
    private final PushGateway gateway;
    private final NativePushSender nativeSender;
    private final UserDirectory users;
    private final EventPusher pusher;
    private final RecentNotices recent;
    private final WebPushTargets webTargets;
    private final Clock clock;
    private final ExecutorService executor = Executors.newVirtualThreadPerTaskExecutor();

    CalendarReminderListener(NotificationRepository repository, PushGateway gateway, NativePushSender nativeSender,
                             UserDirectory users, EventPusher pusher, RecentNotices recent, Clock clock,
                             WebPushTargets webTargets) {
        this.webTargets = webTargets;
        this.recent = recent;
        this.repository = repository;
        this.gateway = gateway;
        this.nativeSender = nativeSender;
        this.users = users;
        this.pusher = pusher;
        this.clock = clock;
    }

    @TransactionalEventListener(fallbackExecution = true)
    void on(ReminderDue event) {
        executor.execute(() -> {
            try {
                deliver(event);
            } catch (RuntimeException e) {
                log.error("Calendar reminder for event {} failed", event.eventId(), e);
            }
        });
    }

    @PreDestroy
    void stop() {
        executor.close();
    }

    void deliver(ReminderDue event) {
        var wanted = new HashSet<UUID>(users.activeAmong(event.recipientIds()));
        if (wanted.isEmpty()) {
            return;
        }
        var now = clock.instant();
        var quiet = repository.quietHours(wanted);
        wanted.removeIf(userId -> quiet.getOrDefault(userId, QuietHours.DEFAULT).quietAt(now));
        if (wanted.isEmpty()) {
            return;
        }
        Map<UUID, UserSummary> names = users.findAll(wanted);
        // 先定下发哪些浏览器订阅（桌面版连着的人不发），再经 WebSocket 发 notification
        var webSubscriptions = webTargets.of(wanted);
        var payloads = new LinkedHashMap<UUID, Map<String, Object>>();
        var sounds = repository.sounds(wanted);
        for (var userId : wanted) {
            var recipient = names.get(userId);
            boolean english = recipient != null && recipient.locale() != null && recipient.locale().startsWith("en");
            var payload = payload(event, english);
            // 和新消息一样带上这个人选的提示音（off 时静音通知）
            payload.put("sound", sounds.getOrDefault(userId, Sounds.DEFAULT).message());
            payloads.put(userId, payload);
            // 记一份给断线后重连的桌面版补弹（RecentNotices）
            pusher.push(List.of(userId), RealtimeEvent.of("notification", null, null, recent.record(userId, null, payload)));
        }
        for (var subscription : webSubscriptions) {
            var bytes = JSON.writeValueAsString(payloads.get(subscription.userId())).getBytes(StandardCharsets.UTF_8);
            var outcome = gateway.send(subscription.target(), new PushGateway.Push(bytes, topic(event.eventId()), true));
            switch (outcome) {
                case SENT -> repository.touch(subscription.id());
                case GONE -> repository.delete(subscription.id());
                case FAILED, SKIPPED -> {
                    // 提醒只发一次；订阅本身还有效
                }
            }
        }
        for (var device : repository.devices(wanted)) {
            var push = new NativePushSender.NativePush(NativePushSender.Kind.MESSAGE,
                PushNotifier.nativeData(payloads.get(device.userId())), "calendar-" + event.eventId(), true);
            var outcome = nativeSender.send(device, push);
            switch (outcome) {
                case SENT -> repository.touchDevice(device.id());
                case GONE -> repository.deleteDevice(device.id());
                case FAILED, SKIPPED -> {
                    // 没配那家推送的密钥，或者暂时不通：提醒只发一次，不重试
                }
            }
        }
    }

    /** 标题是事件标题；正文是「N 分钟后开始」；url 打开日历里的这个事件；tag 让同一个事件的新提醒替换旧的。 */
    static Map<String, Object> payload(ReminderDue event, boolean english) {
        var body = new LinkedHashMap<String, Object>();
        body.put("title", event.title());
        body.put("body", bodyText(event.minutesBefore(), event.allDay(), english));
        body.put("url", "/calendar?event=" + event.eventId());
        body.put("tag", "calendar-" + event.eventId());
        body.put("eventId", event.eventId().toString());
        body.put("startsAt", event.occurrenceStart().toString());
        return body;
    }

    static String bodyText(int minutesBefore, boolean allDay, boolean english) {
        if (allDay && minutesBefore == 0) {
            return english ? "All-day event today" : "今天的全天事件";
        }
        if (allDay && minutesBefore == 1440) {
            return english ? "All-day event tomorrow" : "明天的全天事件";
        }
        if (minutesBefore == 0) {
            return english ? "Starting now" : "现在开始";
        }
        if (minutesBefore == 1440) {
            return english ? "Starts in 1 day" : "1 天后开始";
        }
        if (minutesBefore == 60) {
            return english ? "Starts in 1 hour" : "1 小时后开始";
        }
        return english ? "Starts in " + minutesBefore + " minutes" : minutesBefore + " 分钟后开始";
    }

    /** Topic 请求头最多 32 个字符：去掉横线的 UUID 正好 32 个 */
    private static String topic(UUID eventId) {
        return eventId.toString().replace("-", "");
    }
}
