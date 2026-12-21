package app.chat.support;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;

/**
 * 测试用的时钟：每个测试开始时停在「现在」，之后不走，只在测试里拨快（通话的 30 秒、60 秒规则）。
 * 时间停着，算出来的时长才是准的（不会因为测试本身跑了几十毫秒差一秒）。
 */
public class MutableClock extends Clock {

    private volatile Instant now = wholeSecondNow();

    /** 回到真实的现在（每个测试前调用）。 */
    public void reset() {
        now = wholeSecondNow();
    }

    /** 从整秒开始：LiveKit 的 webhook 时间只到秒，这样测试里两边对得上。 */
    private static Instant wholeSecondNow() {
        return Instant.now().truncatedTo(ChronoUnit.SECONDS);
    }

    /** 拨到某个时刻（日报提醒要在工作日 17:30 测）。 */
    public void set(Instant instant) {
        now = instant;
    }

    public void advance(Duration duration) {
        now = now.plus(duration);
    }

    @Override
    public ZoneId getZone() {
        return ZoneOffset.UTC;
    }

    @Override
    public Clock withZone(ZoneId zone) {
        return this;
    }

    @Override
    public Instant instant() {
        return now;
    }
}
