package app.chat.notification.internal;

import app.chat.identity.UserDirectory;
import app.chat.shared.ratelimit.RateLimiter;
import app.chat.shared.security.CurrentUser;
import app.chat.shared.web.ApiException;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.net.URI;
import java.time.DateTimeException;
import java.time.DayOfWeek;
import java.time.Duration;
import java.time.LocalTime;
import java.time.ZoneId;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.stream.Collectors;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
class NotificationController {

    private static final String TIME = "^([01][0-9]|2[0-3]):[0-5][0-9]$";
    private static final int TESTS_PER_HOUR = 10;
    // 和 Sounds 里的名单一样（注解里只能写常量）
    private static final String MESSAGE_SOUNDS = "^(off|chime|drop|tap)$";
    private static final String CALL_SOUNDS = "^(off|classic|soft|bright)$";

    /** 和浏览器 PushSubscription.toJSON() 的格式一样，前端直接把它发过来 */
    record SubscribeRequest(@NotBlank @Size(max = 1000) String endpoint, @NotNull @Valid Keys keys) {
    }

    record Keys(@NotBlank @Size(max = 200) String p256dh, @NotBlank @Size(max = 100) String auth) {
    }

    record UnsubscribeRequest(@NotBlank @Size(max = 1000) String endpoint) {
    }

    record PushKey(String publicKey) {
    }

    /**
     * 手机 App 登记这台手机：provider 是哪家推送（fcm 谷歌 / hms 华为 / apns 苹果普通推送 / apns_voip 苹果来电推送），
     * token 是那家给的设备 token（苹果的是十六进制字符串）。sandbox 只有 iPhone 用：开发版 App 的 token 是苹果测试服务器的，不带就是 false
     */
    record DeviceRequest(@NotNull @Pattern(regexp = "^(fcm|hms|apns|apns_voip)$") String provider,
                         @NotBlank @Size(max = 4096) String token, @Size(max = 40) String appVersion, Boolean sandbox) {
    }

    /** 苹果的设备 token 是十六进制（现在是 64 个字符），它会放进发送地址里，别的字符一律不收 */
    private static final java.util.regex.Pattern APNS_TOKEN = java.util.regex.Pattern.compile("^[0-9a-fA-F]{32,200}$");

    record RemoveDeviceRequest(@NotBlank @Size(max = 4096) String token) {
    }

    /**
     * quietEnabled：每天的时段开没开；quietDaysEnabled + quietDays：哪几天全天（1 = 周一……7 = 周日）。两个开关互不影响。
     * messageSound、callSound：消息提示音、来电铃声（off 是不响），保存时不带就不改（旧页面只发免打扰）
     */
    record Settings(boolean quietEnabled, @NotNull @Pattern(regexp = TIME) String quietFrom,
                    @NotNull @Pattern(regexp = TIME) String quietTo, boolean quietDaysEnabled,
                    @NotNull @Size(max = 7) List<@NotNull @Min(1) @Max(7) Integer> quietDays,
                    @NotBlank @Size(max = 64) String timeZone,
                    @Pattern(regexp = MESSAGE_SOUNDS) String messageSound,
                    @Pattern(regexp = CALL_SOUNDS) String callSound) {

        static Settings of(QuietHours quiet, Sounds sounds) {
            return new Settings(quiet.daily(), quiet.from().toString(), quiet.to().toString(), quiet.daysEnabled(),
                quiet.days().stream().map(DayOfWeek::getValue).sorted().toList(), quiet.timeZone(),
                sounds.message(), sounds.call());
        }
    }

    record TestResult(int sent) {
    }

    /** 桌面版重连后补弹用：latest 是现在最大的号，items 是号比 after 大的通知（内容同 notification 事件，带 noticeId） */
    record Recent(long latest, List<Map<String, Object>> items) {
    }

    private final NotificationRepository repository;
    private final PushNotifier notifier;
    private final RecentNotices recent;
    private final VapidKeys keys;
    private final UserDirectory users;
    private final RateLimiter limiter;
    private final List<String> allowedHosts;

    NotificationController(NotificationRepository repository, PushNotifier notifier, RecentNotices recent, VapidKeys keys,
                           UserDirectory users, RateLimiter limiter, @Value("${chat.push.allowed-hosts}") List<String> allowedHosts) {
        this.repository = repository;
        this.recent = recent;
        this.notifier = notifier;
        this.keys = keys;
        this.users = users;
        this.limiter = limiter;
        this.allowedHosts = allowedHosts.stream().map(h -> h.strip().toLowerCase(Locale.ROOT)).toList();
    }

    @GetMapping("/api/notifications/push-key")
    PushKey pushKey() {
        return new PushKey(keys.publicKeyText());
    }

    /** 这台设备打开通知。同一个浏览器重复调用没关系（每次打开页面都会补一次，防止服务器上丢了） */
    @PostMapping("/api/notifications/subscriptions")
    ResponseEntity<Void> subscribe(@AuthenticationPrincipal CurrentUser user, @Valid @RequestBody SubscribeRequest request) {
        requireKnownPushService(request.endpoint());
        try {
            WebPushCrypto.publicKey(WebPushCrypto.unbase64(request.keys().p256dh()));
            if (WebPushCrypto.unbase64(request.keys().auth()).length != 16) {
                throw new IllegalArgumentException("auth must be 16 bytes");
            }
        } catch (IllegalArgumentException e) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "invalid_subscription", "Push subscription keys are invalid");
        }
        repository.subscribe(user.id(), request.endpoint(), request.keys().p256dh(), request.keys().auth());
        return ResponseEntity.noContent().build();
    }

    /** 这台设备关掉通知（或者退出登录前） */
    @PostMapping("/api/notifications/subscriptions/remove")
    ResponseEntity<Void> unsubscribe(@AuthenticationPrincipal CurrentUser user,
                                     @Valid @RequestBody UnsubscribeRequest request) {
        repository.unsubscribe(user.id(), request.endpoint());
        return ResponseEntity.noContent().build();
    }

    /** 手机 App 打开（登录后、token 变了时）登记这台手机，重复调用没关系。iPhone 每次登记两个 token（apns 和 apns_voip） */
    @PostMapping("/api/notifications/devices")
    ResponseEntity<Void> registerDevice(@AuthenticationPrincipal CurrentUser user, @Valid @RequestBody DeviceRequest request) {
        if (request.provider().startsWith("apns") && !APNS_TOKEN.matcher(request.token()).matches()) {
            throw ApiException.invalidField("token", "invalid", "APNs device token must be hex");
        }
        repository.saveDevice(user.id(), request.provider(), request.token(), request.appVersion(),
            Boolean.TRUE.equals(request.sandbox()));
        return ResponseEntity.noContent().build();
    }

    /** 安卓 App 退出登录前删掉这台手机，下一个在这台手机上登录的人不会收到你的通知 */
    @PostMapping("/api/notifications/devices/remove")
    ResponseEntity<Void> removeDevice(@AuthenticationPrincipal CurrentUser user, @Valid @RequestBody RemoveDeviceRequest request) {
        repository.removeDevice(user.id(), request.token());
        return ResponseEntity.noContent().build();
    }

    /** 给自己的所有设备发一条测试通知，确认真的能收到 */
    @PostMapping("/api/notifications/test")
    TestResult test(@AuthenticationPrincipal CurrentUser user) {
        long wait = limiter.acquire("push-test:" + user.id(), TESTS_PER_HOUR, Duration.ofHours(1));
        if (wait > 0) {
            throw ApiException.tooManyAttempts(wait);
        }
        boolean english = users.find(user.id()).map(u -> u.locale() != null && u.locale().startsWith("en")).orElse(false);
        return new TestResult(notifier.sendTest(user.id(), english));
    }

    /**
     * 桌面版断线（节能模式、睡眠、网络晃了）又连上后来拿漏掉的通知：号比 after 大的，最多半小时内、20 条，读过的会话不算。
     * 不带 after 只回现在最大的号，桌面版刚连上时拿它当起点
     */
    @GetMapping("/api/notifications/recent")
    Recent recent(@AuthenticationPrincipal CurrentUser user, @RequestParam(required = false) Long after) {
        long latest = recent.latest();
        if (after == null) {
            return new Recent(latest, List.of());
        }
        var items = recent.after(user.id(), after).stream().map(RecentNotices.Notice::withId).toList();
        return new Recent(latest, items);
    }

    @GetMapping("/api/notifications/settings")
    Settings settings(@AuthenticationPrincipal CurrentUser user) {
        return Settings.of(repository.quietHours(user.id()), repository.sounds(user.id()));
    }

    @PutMapping("/api/notifications/settings")
    Settings saveSettings(@AuthenticationPrincipal CurrentUser user, @Valid @RequestBody Settings request) {
        try {
            ZoneId.of(request.timeZone());
        } catch (DateTimeException e) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "validation_failed", "Unknown time zone");
        }
        var days = request.quietDays().stream().map(DayOfWeek::of).collect(Collectors.toSet());
        var quiet = new QuietHours(request.quietEnabled(), LocalTime.parse(request.quietFrom()),
            LocalTime.parse(request.quietTo()), request.quietDaysEnabled(), days, request.timeZone());
        repository.saveQuietHours(user.id(), quiet);
        var sounds = repository.sounds(user.id());
        if (request.messageSound() != null || request.callSound() != null) {
            sounds = new Sounds(request.messageSound() == null ? sounds.message() : request.messageSound(),
                request.callSound() == null ? sounds.call() : request.callSound());
            repository.saveSounds(user.id(), sounds);
        }
        return Settings.of(quiet, sounds);
    }

    /**
     * 推送地址只接受几家浏览器厂商的推送服务。服务器会往这个地址发请求，不限制的话别人可以填内网地址，
     * 让我们的服务器去访问内网（SSRF）。
     */
    private void requireKnownPushService(String endpoint) {
        URI uri;
        try {
            uri = URI.create(endpoint);
        } catch (IllegalArgumentException e) {
            throw invalidEndpoint();
        }
        var host = uri.getHost() == null ? "" : uri.getHost().toLowerCase(Locale.ROOT);
        if (!"https".equals(uri.getScheme()) || uri.getPort() != -1 && uri.getPort() != 443 || uri.getUserInfo() != null) {
            throw invalidEndpoint();
        }
        boolean known = allowedHosts.stream().anyMatch(allowed -> allowed.startsWith("*.")
            ? host.endsWith(allowed.substring(1)) : host.equals(allowed));
        if (!known) {
            throw invalidEndpoint();
        }
    }

    private static ApiException invalidEndpoint() {
        return new ApiException(HttpStatus.BAD_REQUEST, "invalid_subscription", "Unknown push service");
    }
}
