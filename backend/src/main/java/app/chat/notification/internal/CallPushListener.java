package app.chat.notification.internal;

import app.chat.call.CallEvents.CallRinging;
import app.chat.call.CallEvents.RingingStopped;
import app.chat.identity.Department;
import app.chat.identity.UserDirectory;
import app.chat.identity.UserSummary;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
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

    private final NotificationRepository repository;
    private final NativePushSender nativeSender;
    private final PushGateway gateway;
    private final UserDirectory users;
    // 一个线程按顺序发：快速拒接或取消时，取消推送不能跑到来电推送前面去
    private final ExecutorService executor =
        Executors.newSingleThreadExecutor(r -> Thread.ofPlatform().name("call-push").daemon().unstarted(r));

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
    Set<UUID> silent(Set<UUID> userIds, Map<UUID, Sounds> chosen) {
        var result = new HashSet<>(quiet.quietAt(userIds, clock.instant()));
        chosen.forEach((userId, sounds) -> {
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
            var chosen = repository.sounds(callees);
            var silent = silent(callees, chosen);
            // 每人一份：带上这个人选的来电铃声 callSound（iPhone 外壳按它挑铃声文件，安卓外壳不看），不该出声的加 silent=true
            var pushes = new HashMap<UUID, NativePushSender.NativePush>();
            for (var userId : callees) {
                var own = new LinkedHashMap<>(data);
                own.put("callSound", chosen.getOrDefault(userId, Sounds.DEFAULT).call());
                if (silent.contains(userId)) {
                    own.put("silent", "true");
                }
                pushes.put(userId, new NativePushSender.NativePush(NativePushSender.Kind.CALL, own, collapseKey(event.callId()), true));
            }
            for (var device : repository.devices(callees)) {
                deliver(device, pushes.get(device.userId()));
            }
            deliverWeb(event, department, callees, silent);
        } catch (RuntimeException e) {
            log.error("Call push for call {} failed", event.callId(), e);
        }
    }

    /** 浏览器推送：每个人按自己的界面语言写标题，来电铃声关了或免打扰里的发静音通知 */
    private void deliverWeb(CallRinging event, Department department, Set<UUID> callees, Set<UUID> silent) {
        var subscriptions = webTargets.of(callees);
        if (subscriptions.isEmpty()) {
            return;
        }
        Map<UUID, UserSummary> people = users.findAll(callees);
        for (var subscription : subscriptions) {
            var userId = subscription.userId();
            var person = people.get(userId);
            boolean english = person != null && person.locale() != null && person.locale().startsWith("en");
            var payload = webPayload(event, department, english, silent.contains(userId));
            var push = new PushGateway.Push(JSON.writeValueAsString(payload).getBytes(StandardCharsets.UTF_8),
                event.callId().toString().replace("-", ""), true);
            var outcome = gateway.send(subscription.target(), push);
            switch (outcome) {
                case SENT -> repository.touch(subscription.id());
                case GONE -> repository.delete(subscription.id());
                case FAILED, SKIPPED -> {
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
        try {
            var data = new LinkedHashMap<String, String>();
            data.put("type", "call_cancel");
            data.put("callId", event.callId().toString());
            var push = new NativePushSender.NativePush(NativePushSender.Kind.CALL_CANCEL, data, collapseKey(event.callId()), true);
            for (var device : repository.devices(event.userIds())) {
                deliver(device, push);
            }
        } catch (RuntimeException e) {
            log.error("Call cancel push for call {} failed", event.callId(), e);
        }
    }

    @PreDestroy
    void shutdown() {
        executor.close();
    }

    private void deliver(NativePushSender.Device device, NativePushSender.NativePush push) {
        var outcome = nativeSender.send(device, push);
        switch (outcome) {
            case SENT -> repository.touchDevice(device.id());
            case GONE -> repository.deleteDevice(device.id());
            case FAILED -> {
                // 没配那家推送的密钥，或者推送服务暂时不通：来电响铃本来就只有几十秒，不重试
            }
            case SKIPPED -> {
                // 这台设备不收这种推送（iPhone：来电走 VoIP token，普通 token 不收来电；VoIP token 不收取消）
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
