package app.chat.notification.internal;

import app.chat.call.CallEvents.CallRinging;
import app.chat.call.CallEvents.RingingStopped;
import app.chat.identity.Department;
import app.chat.identity.UserDirectory;
import app.chat.identity.UserSummary;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import jakarta.annotation.PreDestroy;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.transaction.event.TransactionalEventListener;
import org.springframework.stereotype.Component;
import tools.jackson.databind.json.JsonMapper;

/**
 * 来电时给被叫的安卓手机发原生推送（外壳弹全屏来电界面），不用再响时发一条取消。
 * 来电照样推：电话没接到比消息晚看到严重得多（ADR-0022）。但免打扰（或专注时间）里、或者来电铃声选了「关」的人，
 * 推送里带 silent=true，外壳用不响、不震动的渠道，界面照样弹。
 *
 * <p>也给浏览器推送的订阅发一条「某某 来电」（iPhone 主屏幕上的网页版关着时也能知道有人打来）：页面开着在看时 service worker 不弹，
 * 点开后页面经 GET /api/calls/ringing 找到还在响的电话、弹来电界面。浏览器推送没法收回，所以不发取消：
 * 通知的 tag 是会话 id，没接的话随后那条「未接来电」消息的推送会把它换掉。桌面版靠 WebSocket 的 call.* 事件。
 *
 * <p>事务提交后在单独的线程里按顺序发，推送服务慢不会拖慢通话操作。日志里不记名字和 token（ADR-0011）。
 */
@Component
class CallPushListener {

    private static final Logger log = LoggerFactory.getLogger(CallPushListener.class);
    private static final JsonMapper JSON = JsonMapper.builder().build();
    static final int MAX_NAME = 80;
    /**
     * iPhone 网页版关着、锁屏时一条推送只响一声，系统不让网页一直放铃声：响铃期间隔几秒再发一条，听起来就是一直在响。
     * 服务器 30 秒算未接，最后一次要早一点，免得比「未接来电」还晚到
     */
    static final Duration REPEAT_EVERY = Duration.ofSeconds(5);
    static final int REPEATS = 5;

    private final NotificationRepository repository;
    private final NativePushSender nativeSender;
    private final PushGateway gateway;
    private final UserDirectory users;
    // 一个线程按顺序发：快速拒接或取消时，取消推送不能跑到来电推送前面去
    private final ExecutorService executor =
        Executors.newSingleThreadExecutor(r -> Thread.ofPlatform().name("call-push").daemon().unstarted(r));

    // 重复提醒单独排：苹果的推送服务慢时不耽误上面的取消来电
    private final ScheduledExecutorService repeater =
        Executors.newSingleThreadScheduledExecutor(r -> Thread.ofPlatform().name("call-repeat").daemon().unstarted(r));
    /** 正在响的通话 → 还在响的人。接了、拒了、挂了就拿掉，重复提醒跟着停 */
    private final Map<UUID, Set<UUID>> ringing = new ConcurrentHashMap<>();

    private final QuietLookup quiet;
    private final WebPushTargets webTargets;
    private final Clock clock = Clock.systemUTC();

    CallPushListener(NotificationRepository repository, NativePushSender nativeSender, PushGateway gateway, UserDirectory users,
                     QuietLookup quiet, WebPushTargets webTargets) {
        this.webTargets = webTargets;
        this.repository = repository;
        this.nativeSender = nativeSender;
        this.gateway = gateway;
        this.users = users;
        this.quiet = quiet;
    }

    /** 这些人里来电时不该出声的：免打扰（或专注时间）里的，和来电铃声选了「关」的 */
    Set<UUID> silent(Set<UUID> userIds) {
        var result = new HashSet<>(quiet.quietAt(userIds, clock.instant()));
        repository.sounds(userIds).forEach((userId, sounds) -> {
            if (sounds.callSilent()) {
                result.add(userId);
            }
        });
        return result;
    }

    @TransactionalEventListener(fallbackExecution = true)
    void on(CallRinging event) {
        executor.execute(() -> ring(event));
    }

    private void ring(CallRinging event) {
        try {
            // 停用了的账号不再收任何提醒
            var callees = users.activeAmong(event.calleeIds());
            if (callees.isEmpty()) {
                return;
            }
            var department = users.find(event.callerId()).map(UserSummary::department).orElse(null);
            var data = new LinkedHashMap<String, String>();
            data.put("type", "call");
            data.put("callId", event.callId().toString());
            data.put("conversationId", event.conversationId().toString());
            data.put("kind", event.kind());
            data.put("callerName", truncate(event.callerName()));
            // 外壳没有头像照片时画名字头一个字，按 callerId 配色（和网页一样）
            data.put("callerId", event.callerId().toString());
            if (event.callerAvatarUrl() != null) {
                data.put("callerAvatarUrl", event.callerAvatarUrl());
            }
            // 来电界面名字下面的部门：外壳按手机语言挑中文名或英文名
            if (department != null && department.nameZh() != null) {
                data.put("callerDepartmentZh", truncate(department.nameZh()));
            }
            if (department != null && department.nameEn() != null) {
                data.put("callerDepartmentEn", truncate(department.nameEn()));
            }
            // 通话只有私聊和小群会响铃，它们不属于团队
            data.put("url", "/chat/c/" + event.conversationId());
            var silent = silent(callees);
            var loud = new HashSet<>(callees);
            loud.removeAll(silent);
            if (!loud.isEmpty()) {
                deliver(loud, new NativePushSender.NativePush(NativePushSender.Kind.CALL, data, collapseKey(event.callId()), true));
            }
            if (!silent.isEmpty()) {
                var quietData = new LinkedHashMap<>(data);
                quietData.put("silent", "true");
                deliver(silent,
                    new NativePushSender.NativePush(NativePushSender.Kind.CALL, quietData, collapseKey(event.callId()), true));
            }
            ringing.put(event.callId(), Set.copyOf(loud));
            deliverWeb(event, department, callees, silent, false);
            repeat(event, department, 1);
        } catch (RuntimeException e) {
            log.error("Call push for call {} failed", event.callId(), e);
        }
    }

    /** 隔几秒再提醒一次还在响的人（只有 iPhone；选了不响的人不重复） */
    private void repeat(CallRinging event, Department department, int round) {
        repeater.schedule(() -> {
            var still = ringing.getOrDefault(event.callId(), Set.of());
            if (!still.isEmpty()) {
                try {
                    deliverWeb(event, department, still, Set.of(), true);
                } catch (RuntimeException e) {
                    log.error("Call reminder push for call {} failed", event.callId(), e);
                }
                if (round < REPEATS) {
                    repeat(event, department, round + 1);
                    return;
                }
            }
            ringing.remove(event.callId());
        }, REPEAT_EVERY.toMillis(), TimeUnit.MILLISECONDS);
    }

    /** 浏览器推送：每个人按自己的界面语言写标题，来电铃声关了或免打扰里的发静音通知 */
    private void deliverWeb(CallRinging event, Department department, Set<UUID> callees, Set<UUID> silent, boolean again) {
        var subscriptions = webTargets.of(callees).stream().filter(s -> !again || s.target().apple()).toList();
        if (subscriptions.isEmpty()) {
            return;
        }
        Map<UUID, UserSummary> people = users.findAll(callees);
        for (var subscription : subscriptions) {
            var userId = subscription.userId();
            // 重复提醒发到一半时接了、挂了：剩下的不发
            if (again && !ringing.getOrDefault(event.callId(), Set.of()).contains(userId)) {
                continue;
            }
            var person = people.get(userId);
            boolean english = person != null && person.locale() != null && person.locale().startsWith("en");
            var payload = webPayload(event, department, english, silent.contains(userId));
            var push = new PushGateway.Push(JSON.writeValueAsString(payload).getBytes(StandardCharsets.UTF_8),
                event.callId().toString().replace("-", ""), true, NativePushSender.RING_TTL_SECONDS);
            var outcome = gateway.send(subscription.target(), push);
            switch (outcome) {
                case SENT -> repository.touch(subscription.id());
                case GONE -> repository.delete(subscription.id());
                case FAILED -> {
                    // 来电只响几十秒，不重试
                }
            }
        }
    }

    /**
     * 浏览器推送的内容：标题「某某 来电」，正文「部门 · 语音通话」。tag 是会话 id（和消息推送一样），
     * 没接时随后的「未接来电」推送替换掉它，通知中心里不会留着一条过时的「来电」
     */
    static Map<String, Object> webPayload(CallRinging event, Department department, boolean english, boolean silent) {
        var name = truncate(event.callerName());
        var kind = "video".equals(event.kind()) ? (english ? "Video call" : "视频通话") : (english ? "Voice call" : "语音通话");
        var dept = department == null ? null
            : english ? firstNonBlank(department.nameEn(), department.nameZh()) : firstNonBlank(department.nameZh(), department.nameEn());
        var body = new LinkedHashMap<String, Object>();
        body.put("type", "call");
        body.put("title", english ? name + " is calling" : name + " 来电");
        body.put("body", dept == null ? kind : dept + " · " + kind);
        body.put("url", "/chat/c/" + event.conversationId());
        body.put("tag", event.conversationId().toString());
        body.put("conversationId", event.conversationId().toString());
        body.put("callId", event.callId().toString());
        body.put("senderId", event.callerId().toString());
        body.put("senderAvatarUrl", event.callerAvatarUrl());
        body.put("sound", silent ? "off" : "default");
        return body;
    }

    private static String firstNonBlank(String a, String b) {
        if (a != null && !a.isBlank()) {
            return a.trim();
        }
        return b != null && !b.isBlank() ? b.trim() : null;
    }

    @TransactionalEventListener(fallbackExecution = true)
    void on(RingingStopped event) {
        executor.execute(() -> stop(event));
    }

    private void stop(RingingStopped event) {
        ringing.computeIfPresent(event.callId(), (id, people) -> {
            var rest = new HashSet<>(people);
            rest.removeAll(event.userIds());
            return rest.isEmpty() ? null : rest;
        });
        try {
            var data = new LinkedHashMap<String, String>();
            data.put("type", "call_cancel");
            data.put("callId", event.callId().toString());
            deliver(event.userIds(),
                new NativePushSender.NativePush(NativePushSender.Kind.CALL_CANCEL, data, collapseKey(event.callId()), true));
        } catch (RuntimeException e) {
            log.error("Call cancel push for call {} failed", event.callId(), e);
        }
    }

    @PreDestroy
    void shutdown() {
        repeater.shutdownNow();
        executor.close();
    }

    private void deliver(Set<UUID> userIds, NativePushSender.NativePush push) {
        for (var device : repository.devices(userIds)) {
            var outcome = nativeSender.send(device, push);
            switch (outcome) {
                case SENT -> repository.touchDevice(device.id());
                case GONE -> repository.deleteDevice(device.id());
                case FAILED -> {
                    // 没配那家推送的密钥，或者推送服务暂时不通：来电响铃本来就只有几十秒，不重试
                }
            }
        }
    }

    private static String collapseKey(UUID callId) {
        return "call-" + callId;
    }

    static String truncate(String name) {
        if (name == null) {
            return "?";
        }
        return name.length() <= MAX_NAME ? name : name.substring(0, MAX_NAME);
    }
}
