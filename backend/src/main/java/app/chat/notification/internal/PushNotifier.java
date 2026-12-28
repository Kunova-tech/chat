package app.chat.notification.internal;

import app.chat.conversation.MessageEvents.ConversationRead;
import app.chat.conversation.MessageEvents.MessageEdited;
import app.chat.conversation.MessageEvents.MessagePosted;
import app.chat.conversation.MessageLookup;
import app.chat.conversation.UnreadTotals;
import app.chat.identity.UserDirectory;
import app.chat.identity.UserSummary;
import app.chat.realtime.EventPusher;
import app.chat.realtime.Presence;
import app.chat.realtime.RealtimeEvent;
import jakarta.annotation.PreDestroy;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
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
 * 有新消息时决定给谁发浏览器推送，并发出去。
 *
 * <p>规则：
 * <ul>
 *   <li>会话设成「不通知」（none）的人不发；</li>
 *   <li>频道（话题也是频道）、私聊、小群都是每条都发；设成「只看 @我」（mentions）的只在 @我（频道里 @all 也算）时发；</li>
 *   <li>正在免打扰时段的人不发；</li>
 *   <li>账号停用了（或公司停用了）的人不发；</li>
 *   <li>正在某一台设备上看着这个会话的人，哪台设备都不发（{@link Presence#viewingAmong}）；过一会儿还没读、也不在看了再补发
 *       （{@link UnseenLater}）；</li>
 *   <li>页面开着、在看别的会话时照发，由那台设备自己决定不弹（service worker、安卓外壳、桌面版网页）。</li>
 * </ul>
 * 编辑了消息也按同样的规则再提醒一次，标题写「编辑了消息」；自己删掉了那条的人不发，正看着会话的人不补发。
 * 同一批人还会经 WebSocket 收到一条 {@code notification} 事件，Windows 桌面版用它弹系统通知
 * （Electron 不支持浏览器推送）；安卓 App 收原生推送（FCM / 华为），规则只在这里写一次。
 * 在别处读过一个会话后，给这个人的安卓设备发一条静默的「已读」，外壳清掉那个会话的通知。
 * 消息提交成功后才处理，在单独的虚拟线程里发，推送服务慢不会拖慢发消息。
 */
@Component
class PushNotifier {

    private static final Logger log = LoggerFactory.getLogger(PushNotifier.class);
    private static final JsonMapper JSON = JsonMapper.builder().build();

    private final NotificationRepository repository;
    private final PushGateway gateway;
    private final NativePushSender nativeSender;
    private final UserDirectory users;
    private final EventPusher pusher;
    private final QuietLookup quiet;
    private final WebPushTargets webTargets;
    private final RecentNotices recent;
    private final UnreadTotals unread;
    private final Presence presence;
    private final UnseenLater unseen;
    private final MessageLookup messages;
    private final Clock clock;
    private final ExecutorService executor = Executors.newVirtualThreadPerTaskExecutor();

    PushNotifier(NotificationRepository repository, PushGateway gateway, NativePushSender nativeSender, UserDirectory users,
                 EventPusher pusher, QuietLookup quiet, RecentNotices recent, WebPushTargets webTargets, UnreadTotals unread,
                 Presence presence, UnseenLater unseen, MessageLookup messages) {
        this.messages = messages;
        this.presence = presence;
        this.unseen = unseen;
        this.unread = unread;
        this.webTargets = webTargets;
        this.quiet = quiet;
        this.recent = recent;
        this.repository = repository;
        this.gateway = gateway;
        this.nativeSender = nativeSender;
        this.users = users;
        this.pusher = pusher;
        this.clock = Clock.systemUTC();
    }

    @TransactionalEventListener(fallbackExecution = true)
    void on(MessagePosted event) {
        deliverLater(event, event.recipients().keySet(), false);
    }

    @TransactionalEventListener(fallbackExecution = true)
    void on(MessageEdited event) {
        deliverLater(event.message(), event.message().recipients().keySet(), true);
    }

    private void deliverLater(MessagePosted event, Collection<UUID> to, boolean edited) {
        executor.execute(() -> {
            try {
                deliver(event, to, edited);
            } catch (RuntimeException e) {
                log.error("Push delivery for message {} failed", event.messageId(), e);
            }
        });
    }

    @TransactionalEventListener(fallbackExecution = true)
    void on(ConversationRead event) {
        // 读过了：桌面版重新连上时不再补弹到这条为止的通知
        recent.read(event.userId(), event.conversationId(), event.lastReadSeq());
        unseen.read(event.userId(), event.conversationId(), event.lastReadSeq());
        executor.execute(() -> {
            try {
                var devices = repository.devices(List.of(event.userId()));
                if (devices.isEmpty()) {
                    return;
                }
                var data = new LinkedHashMap<String, String>();
                data.put("type", "read");
                data.put("conversationId", event.conversationId().toString());
                data.put("seq", String.valueOf(event.lastReadSeq()));
                var push = new NativePushSender.NativePush(NativePushSender.Kind.READ, data, "read-" + event.conversationId(),
                    false);
                devices.forEach(device -> send(device, push));
            } catch (RuntimeException e) {
                log.error("Read sync for conversation {} failed", event.conversationId(), e);
            }
        });
    }

    @PreDestroy
    void stop() {
        executor.close();
    }

    /** 这个人要不要因为这条消息收到推送（不算免打扰） */
    static boolean wants(MessagePosted event, UUID userId, String level) {
        if ("none".equals(level)) {
            return false;
        }
        return "all".equals(level) || mentioned(event, userId);
    }

    private void deliver(MessagePosted event, Collection<UUID> to, boolean edited) {
        var wanted = new HashSet<UUID>();
        event.recipients().forEach((userId, level) -> {
            if (to.contains(userId) && wants(event, userId, level)) {
                wanted.add(userId);
            }
        });
        // 停用了的账号（或停用了的公司）不再收任何提醒，订阅也许还没来得及删
        wanted.retainAll(users.activeAmong(wanted));
        if (wanted.isEmpty()) {
            return;
        }
        var now = clock.instant();
        // 免打扰时间里的不推；正在专注时间里、选了「不推送通知」的人也不推（像谷歌日历专注时间的免打扰）
        wanted.removeAll(quiet.quietAt(wanted, now));
        // 正在哪台设备上看着这个会话：消息已经在眼前了，别的设备也不用弹
        var viewing = presence.viewingAmong(wanted, event.conversationId());
        if (!edited) {
            // 编辑不补发：那条多半早就读过，「读到哪」不会再往前走，等到点了也分不出看没看到
            viewing.forEach(userId -> unseen.hold(userId, event, (id, held) -> deliverLater(held, List.of(id), false)));
        }
        wanted.removeAll(viewing);
        if (edited) {
            // 自己删掉了那条、或清空了聊天记录的人：看不到这条消息，也不该再看到它的内容
            wanted.removeIf(userId -> !messages.hiddenFrom(userId, List.of(event.messageId())).isEmpty());
        }
        if (wanted.isEmpty()) {
            return;
        }
        // 等着的时候（UnseenLater 要等几十秒）撤回了：原文不再发出去
        var message = messages.briefs(List.of(event.messageId())).get(event.messageId());
        if (message == null || message.deleted()) {
            return;
        }
        var people = new HashSet<UUID>(wanted);
        people.add(event.senderId());
        Map<UUID, UserSummary> names = users.findAll(people);
        var sender = names.get(event.senderId());
        var senderName = sender == null ? "?" : sender.displayName();
        var senderAvatarUrl = sender == null ? null : sender.avatarUrl();
        // 先定下发哪些浏览器订阅（桌面版连着的人不发），再经 WebSocket 发 notification
        var webSubscriptions = webTargets.of(wanted);
        var payloads = new HashMap<UUID, Map<String, Object>>();
        var sounds = repository.sounds(wanted);
        for (var userId : wanted) {
            var recipient = names.get(userId);
            boolean english = recipient != null && recipient.locale() != null && recipient.locale().startsWith("en");
            var payload = payload(event, senderName, senderAvatarUrl, english, userId, edited);
            // 这个人选的提示音：网页和桌面版放它，off 时浏览器推送发静音通知、安卓用不响的渠道
            payload.put("sound", sounds.getOrDefault(userId, Sounds.DEFAULT).message());
            payloads.put(userId, payload);
            // 桌面版：在线的设备经 WebSocket 收到，窗口不在前台时弹系统通知。也记一份，断线（节能模式、睡眠）的设备重连后补弹
            var desktop = recent.record(userId,
                new RecentNotices.Source(event.conversationId(), event.messageId(), event.seq()), payload);
            pusher.push(List.of(userId), RealtimeEvent.of("notification", event.conversationId(), null, desktop));
        }
        // 浏览器推送多带一项 badge：这个人现在一共多少未读，iPhone 主屏幕图标上的数字（页面没开着也能更新）
        var badges = webSubscriptions.isEmpty() ? Map.<UUID, Long>of()
            : unread.totals(webSubscriptions.stream().map(NotificationRepository.Subscription::userId).distinct().toList());
        for (var subscription : webSubscriptions) {
            var userId = subscription.userId();
            var web = new LinkedHashMap<String, Object>(payloads.get(userId));
            web.put("badge", badges.getOrDefault(userId, 0L));
            var bytes = JSON.writeValueAsString(web).getBytes(StandardCharsets.UTF_8);
            var push = new PushGateway.Push(bytes, topic(event.conversationId()),
                mentioned(event, userId) || "dm".equals(event.conversationType()));
            send(subscription, push);
        }
        for (var device : repository.devices(wanted)) {
            var userId = device.userId();
            var push = new NativePushSender.NativePush(NativePushSender.Kind.MESSAGE, nativeData(payloads.get(userId)),
                event.conversationId().toString(), mentioned(event, userId) || "dm".equals(event.conversationType()));
            send(device, push);
        }
    }

    /** 原生推送的 data 只能是字符串：在网页推送内容前面加 type=message，值转成字符串，空值不放 */
    static Map<String, String> nativeData(Map<String, Object> payload) {
        var data = new LinkedHashMap<String, String>();
        data.put("type", "message");
        payload.forEach((key, value) -> {
            if (value != null) {
                data.put(key, String.valueOf(value));
            }
        });
        return data;
    }

    private static boolean mentioned(MessagePosted event, UUID userId) {
        return event.mentionsAll() || event.mentionIds().contains(userId);
    }

    /** 给自己所有设备发一条测试推送，返回发成功的设备数 */
    int sendTest(UUID userId, boolean english) {
        var body = new LinkedHashMap<String, Object>();
        body.put("title", english ? "Notifications are on" : "通知已开启");
        body.put("body", english ? "You'll get a notification here when someone messages or mentions you."
            : "以后有人私聊你或 @你 时，会在这里提醒你。");
        body.put("url", "/profile");
        body.put("tag", "test");
        body.put("sound", repository.sounds(userId).message());
        var push = new PushGateway.Push(JSON.writeValueAsString(body).getBytes(StandardCharsets.UTF_8), "test", true);
        int sent = 0;
        for (var subscription : repository.subscriptions(List.of(userId))) {
            if (send(subscription, push) == PushGateway.Outcome.SENT) {
                sent++;
            }
        }
        var nativePush = new NativePushSender.NativePush(NativePushSender.Kind.MESSAGE, nativeData(body), "test", true);
        for (var device : repository.devices(List.of(userId))) {
            if (send(device, nativePush) == PushGateway.Outcome.SENT) {
                sent++;
            }
        }
        return sent;
    }

    private PushGateway.Outcome send(NotificationRepository.Subscription subscription, PushGateway.Push push) {
        var outcome = gateway.send(subscription.target(), push);
        switch (outcome) {
            case SENT -> repository.touch(subscription.id());
            case GONE -> repository.delete(subscription.id());
            case FAILED -> {
                // 下一条消息再试；订阅本身还有效
            }
        }
        return outcome;
    }

    private PushGateway.Outcome send(NativePushSender.Device device, NativePushSender.NativePush push) {
        var outcome = nativeSender.send(device, push);
        switch (outcome) {
            case SENT -> repository.touchDevice(device.id());
            case GONE -> repository.deleteDevice(device.id());
            case FAILED -> {
                // 下一条再试；没配那家推送的密钥时也走这里
            }
        }
        return outcome;
    }

    /**
     * 推送内容（明文 JSON，发出前加密）。标题见 {@link #title}；
     * 正文是消息开头一段，只有附件时写「N 个文件」，语音消息写「语音 0:12」。
     * senderId、senderAvatarUrl 给桌面版的系统通知当图标用；发消息的人没有照片时 senderAvatarUrl 是 null。
     */
    /** 语音时长写成「0:12」「1:05」，不足一秒按一秒 */
    static String clock(int ms) {
        int seconds = Math.max(1, Math.round(ms / 1000f));
        return seconds / 60 + ":" + String.format("%02d", seconds % 60);
    }

    static Map<String, Object> payload(MessagePosted event, String senderName, String senderAvatarUrl, boolean english,
                                       UUID userId) {
        return payload(event, senderName, senderAvatarUrl, english, userId, false);
    }

    /** edited：这是编辑后的提醒，标题写「编辑了消息」，另带 edited = true（网页靠它知道同一条消息要再响一次） */
    static Map<String, Object> payload(MessagePosted event, String senderName, String senderAvatarUrl, boolean english,
                                       UUID userId, boolean edited) {
        var lines = new ArrayList<String>();
        if (event.callKind() != null) {
            lines.add(english ? "Missed call" : "未接来电");
        } else if (event.sticker()) {
            var label = english ? "Sticker" : "贴纸";
            lines.add(event.preview().isEmpty() ? label : label + " " + event.preview());
        } else if (!event.preview().isEmpty()) {
            lines.add(event.preview());
        }
        if (event.voiceMs() != null && event.preview().isEmpty()) {
            lines.add("🎤 " + (english ? "Voice message " : "语音 ") + clock(event.voiceMs()));
        } else if (event.roundMs() != null && event.preview().isEmpty()) {
            var label = english ? "Video message" : "视频消息";
            lines.add("📹 " + (event.roundMs() > 0 ? label + " " + clock(event.roundMs()) : label));
        } else if (event.attachmentCount() > 0 && event.preview().isEmpty()) {
            int n = event.attachmentCount();
            lines.add("📎 " + (english ? n + (n == 1 ? " file" : " files") : n + " 个文件"));
        }
        var body = new LinkedHashMap<String, Object>();
        body.put("title", title(event, senderName, english, userId, edited));
        body.put("body", String.join("\n", lines));
        // 聊天（私聊、小群）不属于团队，地址是 /chat/c/...；频道是 /t/团队/c/...
        body.put("url", event.teamId() == null ? "/chat/c/" + event.conversationId()
            : "/t/" + event.teamId() + "/c/" + event.conversationId());
        body.put("tag", event.conversationId().toString());
        body.put("conversationId", event.conversationId().toString());
        body.put("messageId", event.messageId().toString());
        body.put("mention", mentioned(event, userId));
        body.put("senderId", event.senderId().toString());
        body.put("senderAvatarUrl", senderAvatarUrl);
        if (edited) {
            body.put("edited", true);
        }
        return body;
    }

    /**
     * 标题：发消息的人，频道和小群里再写他对 userId 做了什么（提到了你、提到了所有人、回复了你，只写最前面的一样），
     * 最后是会话名：手机上标题太长会截断，先截掉的是会话名。私聊只有名字。
     * 编辑了消息的一律写「编辑了消息」（私聊也写），不写提到、回复。
     */
    private static String title(MessagePosted event, String senderName, boolean english, UUID userId,
                                boolean edited) {
        boolean channel = "channel".equals(event.conversationType());
        if (!channel && !"group".equals(event.conversationType())) {
            return edited ? senderName + editedLabel(english) : senderName;
        }
        var title = new StringBuilder(senderName);
        if (edited) {
            title.append(editedLabel(english));
        } else if (event.mentionIds().contains(userId)) {
            title.append(english ? " mentioned you" : " 提到了你");
        } else if (event.mentionsAll()) {
            title.append(english ? " mentioned everyone" : " 提到了所有人");
        } else if (userId.equals(event.replyToSenderId())) {
            title.append(english ? " replied to you" : " 回复了你");
        }
        var name = event.conversationName();
        if (name != null && !name.isBlank()) {
            title.append(channel ? " · #" : " · ").append(name);
        }
        return title.toString();
    }

    private static String editedLabel(boolean english) {
        return english ? " edited a message" : " 编辑了消息";
    }

    /** Topic 请求头最多 32 个 base64url 字符：去掉横线的 UUID 正好 32 个 */
    private static String topic(UUID conversationId) {
        return conversationId.toString().replace("-", "");
    }
}
