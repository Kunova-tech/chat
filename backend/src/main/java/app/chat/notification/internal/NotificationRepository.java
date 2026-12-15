package app.chat.notification.internal;

import java.sql.Time;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** push_subscriptions、native_push_devices 和 notification_settings 三张表 */
@Repository
class NotificationRepository {

    /** 一个用户最多保留这么多台设备的订阅，多了删最久没用的 */
    static final int MAX_SUBSCRIPTIONS = 20;

    record Subscription(UUID id, UUID userId, String endpoint, String p256dh, String auth) {

        PushGateway.Target target() {
            return new PushGateway.Target(endpoint, p256dh, auth);
        }
    }

    private final JdbcClient jdbc;

    NotificationRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /**
     * 保存这台设备的订阅。同一个地址之前属于别人（同一台电脑换了账号登录）时改成现在的用户：
     * 一个浏览器只有一个订阅，只应该收到当前登录的人的通知。
     */
    void subscribe(UUID userId, String endpoint, String p256dh, String auth) {
        jdbc.sql("""
                INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth, last_used_at)
                VALUES (:id, :user, :endpoint, :p256dh, :auth, now())
                ON CONFLICT (endpoint) DO UPDATE
                SET user_id = EXCLUDED.user_id, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth, last_used_at = now()
                """)
            .param("id", UUID.randomUUID()).param("user", userId).param("endpoint", endpoint)
            .param("p256dh", p256dh).param("auth", auth)
            .update();
        jdbc.sql("""
                DELETE FROM push_subscriptions WHERE user_id = :user AND id NOT IN (
                    SELECT id FROM push_subscriptions WHERE user_id = :user
                    ORDER BY last_used_at DESC NULLS LAST, created_at DESC LIMIT :max)
                """)
            .param("user", userId).param("max", MAX_SUBSCRIPTIONS)
            .update();
    }

    void unsubscribe(UUID userId, String endpoint) {
        jdbc.sql("DELETE FROM push_subscriptions WHERE user_id = :user AND endpoint = :endpoint")
            .param("user", userId).param("endpoint", endpoint)
            .update();
    }

    /** 这个人所有设备的推送订阅和安卓 App 的设备（账号停用、公司停用时）。 */
    void deleteAllFor(UUID userId) {
        jdbc.sql("DELETE FROM push_subscriptions WHERE user_id = :user").param("user", userId).update();
        jdbc.sql("DELETE FROM native_push_devices WHERE user_id = :user").param("user", userId).update();
    }

    /**
     * 登记手机 App 这台手机的推送 token。token 之前属于别人（同一台手机换了账号登录）时改成现在的用户。
     * 一个人最多保留 {@link #MAX_SUBSCRIPTIONS} 个，多了删最久没用的。iPhone 一台占两行（apns 和 apns_voip），
     * 20 行也够 10 台；两行每次打开 App 都会重新登记，不会只剩一个太久。
     */
    void saveDevice(UUID userId, String provider, String token, String appVersion, boolean sandbox) {
        jdbc.sql("""
                INSERT INTO native_push_devices (id, user_id, provider, token, app_version, sandbox, last_used_at)
                VALUES (:id, :user, :provider, :token, :version, :sandbox, now())
                ON CONFLICT (token) DO UPDATE
                SET user_id = EXCLUDED.user_id, provider = EXCLUDED.provider, app_version = EXCLUDED.app_version,
                    sandbox = EXCLUDED.sandbox, last_used_at = now()
                """)
            .param("id", UUID.randomUUID()).param("user", userId).param("provider", provider).param("token", token)
            .param("version", appVersion).param("sandbox", sandbox)
            .update();
        jdbc.sql("""
                DELETE FROM native_push_devices WHERE user_id = :user AND id NOT IN (
                    SELECT id FROM native_push_devices WHERE user_id = :user
                    ORDER BY last_used_at DESC NULLS LAST, created_at DESC LIMIT :max)
                """)
            .param("user", userId).param("max", MAX_SUBSCRIPTIONS)
            .update();
    }

    /** 只删自己名下的（别人拿到 token 也删不掉你的） */
    void removeDevice(UUID userId, String token) {
        jdbc.sql("DELETE FROM native_push_devices WHERE user_id = :user AND token = :token")
            .param("user", userId).param("token", token)
            .update();
    }

    List<NativePushSender.Device> devices(Collection<UUID> userIds) {
        if (userIds.isEmpty()) {
            return List.of();
        }
        return jdbc.sql("SELECT id, user_id, provider, token, sandbox FROM native_push_devices WHERE user_id IN (:users)")
            .param("users", userIds)
            .query((rs, i) -> new NativePushSender.Device(rs.getObject("id", UUID.class), rs.getObject("user_id", UUID.class),
                rs.getString("provider"), rs.getString("token"), rs.getBoolean("sandbox")))
            .list();
    }

    void touchDevice(UUID deviceId) {
        jdbc.sql("UPDATE native_push_devices SET last_used_at = now() WHERE id = :id").param("id", deviceId).update();
    }

    void deleteDevice(UUID deviceId) {
        jdbc.sql("DELETE FROM native_push_devices WHERE id = :id").param("id", deviceId).update();
    }

    void delete(UUID subscriptionId) {
        jdbc.sql("DELETE FROM push_subscriptions WHERE id = :id").param("id", subscriptionId).update();
    }

    void touch(UUID subscriptionId) {
        jdbc.sql("UPDATE push_subscriptions SET last_used_at = now() WHERE id = :id").param("id", subscriptionId).update();
    }

    List<Subscription> subscriptions(Collection<UUID> userIds) {
        if (userIds.isEmpty()) {
            return List.of();
        }
        return jdbc.sql("SELECT id, user_id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id IN (:users)")
            .param("users", userIds)
            .query((rs, i) -> new Subscription(rs.getObject("id", UUID.class), rs.getObject("user_id", UUID.class),
                rs.getString("endpoint"), rs.getString("p256dh"), rs.getString("auth")))
            .list();
    }

    boolean hasSubscription(UUID userId, String endpoint) {
        return jdbc.sql("SELECT count(*) FROM push_subscriptions WHERE user_id = :user AND endpoint = :endpoint")
            .param("user", userId).param("endpoint", endpoint)
            .query(Long.class).single() > 0;
    }

    QuietHours quietHours(UUID userId) {
        return quietHours(List.of(userId)).getOrDefault(userId, QuietHours.DEFAULT);
    }

    /** 没保存过设置的用户不在结果里，调用方用 {@link QuietHours#DEFAULT} */
    Map<UUID, QuietHours> quietHours(Collection<UUID> userIds) {
        var result = new HashMap<UUID, QuietHours>();
        if (userIds.isEmpty()) {
            return result;
        }
        jdbc.sql("""
                SELECT user_id, quiet_enabled, quiet_from, quiet_to, quiet_days_enabled, quiet_days, time_zone
                FROM notification_settings WHERE user_id IN (:users)
                """)
            .param("users", userIds)
            .query(rs -> {
                result.put(rs.getObject("user_id", UUID.class), new QuietHours(rs.getBoolean("quiet_enabled"),
                    rs.getTime("quiet_from").toLocalTime(), rs.getTime("quiet_to").toLocalTime(),
                    rs.getBoolean("quiet_days_enabled"), QuietHours.days(rs.getInt("quiet_days")), rs.getString("time_zone")));
            });
        return result;
    }

    Sounds sounds(UUID userId) {
        return sounds(List.of(userId)).getOrDefault(userId, Sounds.DEFAULT);
    }

    /** 没保存过设置的用户不在结果里，调用方用 {@link Sounds#DEFAULT} */
    Map<UUID, Sounds> sounds(Collection<UUID> userIds) {
        var result = new HashMap<UUID, Sounds>();
        if (userIds.isEmpty()) {
            return result;
        }
        jdbc.sql("SELECT user_id, message_sound, call_sound FROM notification_settings WHERE user_id IN (:users)")
            .param("users", userIds)
            .query(rs -> {
                result.put(rs.getObject("user_id", UUID.class),
                    new Sounds(rs.getString("message_sound"), rs.getString("call_sound")));
            });
        return result;
    }

    void saveSounds(UUID userId, Sounds sounds) {
        jdbc.sql("""
                INSERT INTO notification_settings (user_id, message_sound, call_sound) VALUES (:user, :message, :call)
                ON CONFLICT (user_id) DO UPDATE
                SET message_sound = EXCLUDED.message_sound, call_sound = EXCLUDED.call_sound, updated_at = now()
                """)
            .param("user", userId).param("message", sounds.message()).param("call", sounds.call())
            .update();
    }

    void updateTimeZone(UUID userId, String zone) {
        jdbc.sql("UPDATE notification_settings SET time_zone = :zone, updated_at = now() WHERE user_id = :user")
            .param("user", userId).param("zone", zone)
            .update();
    }

    void saveQuietHours(UUID userId, QuietHours quiet) {
        jdbc.sql("""
                INSERT INTO notification_settings
                    (user_id, quiet_enabled, quiet_from, quiet_to, quiet_days_enabled, quiet_days, time_zone)
                VALUES (:user, :daily, :from, :to, :daysEnabled, :days, :zone)
                ON CONFLICT (user_id) DO UPDATE
                SET quiet_enabled = EXCLUDED.quiet_enabled, quiet_from = EXCLUDED.quiet_from, quiet_to = EXCLUDED.quiet_to,
                    quiet_days_enabled = EXCLUDED.quiet_days_enabled, quiet_days = EXCLUDED.quiet_days,
                    time_zone = EXCLUDED.time_zone, updated_at = now()
                """)
            .param("user", userId).param("daily", quiet.daily())
            .param("from", Time.valueOf(quiet.from())).param("to", Time.valueOf(quiet.to()))
            .param("daysEnabled", quiet.daysEnabled()).param("days", (short) QuietHours.mask(quiet.days()))
            .param("zone", quiet.timeZone())
            .update();
    }
}
