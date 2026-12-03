package app.chat.shared.ratelimit;

import java.time.Duration;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Component;

/**
 * 基于 Redis 计数的限速。多台后端共用同一个计数。
 * key 里不要放邮箱明文，调用方先做哈希（日志和 Redis 里都不留个人信息）。
 */
@Component
public class RateLimiter {

    private static final String PREFIX = "chat:limit:";

    private final StringRedisTemplate redis;

    RateLimiter(StringRedisTemplate redis) {
        this.redis = redis;
    }

    /** 计数达到 limit 时返回还要等的秒数，没达到返回 0。不增加计数。 */
    public long retryAfter(String key, int limit) {
        var value = redis.opsForValue().get(PREFIX + key);
        if (value == null || Long.parseLong(value) < limit) {
            return 0;
        }
        return ttlSeconds(key);
    }

    /**
     * 记一次。第一次记时开始计时窗口；达到 limit 的那一刻起锁 lockFor。
     * 返回记完之后的次数。
     */
    public long record(String key, int limit, Duration window, Duration lockFor) {
        var fullKey = PREFIX + key;
        Long count = redis.opsForValue().increment(fullKey);
        long current = count == null ? 1 : count;
        if (current == 1) {
            redis.expire(fullKey, window);
        }
        if (current == limit) {
            redis.expire(fullKey, lockFor);
        }
        return current;
    }

    /** 记一次并检查：超过 limit 就返回要等的秒数，否则返回 0。用于发邮件这类按次数限速。 */
    public long acquire(String key, int limit, Duration window) {
        long count = record(key, Integer.MAX_VALUE, window, window);
        return count > limit ? ttlSeconds(key) : 0;
    }

    public void clear(String key) {
        redis.delete(PREFIX + key);
    }

    private long ttlSeconds(String key) {
        Long ttl = redis.getExpire(PREFIX + key);
        return ttl == null || ttl < 1 ? 1 : ttl;
    }
}
