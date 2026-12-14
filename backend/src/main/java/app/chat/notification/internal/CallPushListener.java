package app.chat.notification.internal;

import app.chat.call.CallEvents.CallRinging;
import app.chat.call.CallEvents.RingingStopped;
import app.chat.identity.UserDirectory;
import java.time.Clock;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import jakarta.annotation.PreDestroy;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.transaction.event.TransactionalEventListener;
import org.springframework.stereotype.Component;

/**
 * 来电时给被叫的安卓手机发原生推送（外壳弹全屏来电界面），不用再响时发一条取消。
 * 来电照样推：电话没接到比消息晚看到严重得多（ADR-0022）。但免打扰（或专注时间）里、或者来电铃声选了「关」的人，
 * 推送里带 silent=true，外壳用不响、不震动的渠道，界面照样弹。
 * 事务提交后在单独的线程里按顺序发，推送服务慢不会拖慢通话操作。只发给安卓 App；网页和桌面版靠 WebSocket 的 call.* 事件。日志里不记名字和 token（ADR-0011）。
 */
@Component
class CallPushListener {

    private static final Logger log = LoggerFactory.getLogger(CallPushListener.class);
    static final int MAX_NAME = 80;

    private final NotificationRepository repository;
    private final NativePushSender nativeSender;
    private final UserDirectory users;
    // 一个线程按顺序发：快速拒接或取消时，取消推送不能跑到来电推送前面去
    private final ExecutorService executor =
        Executors.newSingleThreadExecutor(r -> Thread.ofPlatform().name("call-push").daemon().unstarted(r));

    private final QuietLookup quiet;
    private final Clock clock = Clock.systemUTC();

    CallPushListener(NotificationRepository repository, NativePushSender nativeSender, UserDirectory users, QuietLookup quiet) {
        this.repository = repository;
        this.nativeSender = nativeSender;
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
            var data = new LinkedHashMap<String, String>();
            data.put("type", "call");
            data.put("callId", event.callId().toString());
            data.put("conversationId", event.conversationId().toString());
            data.put("kind", event.kind());
            data.put("callerName", truncate(event.callerName()));
            if (event.callerAvatarUrl() != null) {
                data.put("callerAvatarUrl", event.callerAvatarUrl());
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
        } catch (RuntimeException e) {
            log.error("Call push for call {} failed", event.callId(), e);
        }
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
            deliver(event.userIds(),
                new NativePushSender.NativePush(NativePushSender.Kind.CALL_CANCEL, data, collapseKey(event.callId()), true));
        } catch (RuntimeException e) {
            log.error("Call cancel push for call {} failed", event.callId(), e);
        }
    }

    @PreDestroy
    void shutdown() {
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
