package app.chat.shared.tally;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.UUID;

/**
 * 会话「文件」分页（媒体、文件、链接）第一页带的数字：一共几个、每天几个、谁发过。
 * 每天按看的人的时区算；onlySender 有值时总数和每天只算这个人的，谁发过不受影响（换个人筛还要选得到）
 */
public final class SharedTally {

    /** 某一天一共几个，不管翻到第几页 */
    public record Day(String date, long count) {
    }

    private final ZoneId zone;
    private final UUID onlySender;
    private final TreeMap<LocalDate, Long> days = new TreeMap<>(Comparator.reverseOrder());
    private final Map<UUID, Long> senders = new HashMap<>();
    private long total;

    public SharedTally(ZoneId zone, UUID onlySender) {
        this.zone = zone;
        this.onlySender = onlySender;
    }

    /** 设备报的时区。不认识（浏览器的时区表比服务器新）时按 UTC 数，不能让整页打不开；没给是 null */
    public static ZoneId zone(String name) {
        if (name == null) {
            return null;
        }
        return ZoneId.getAvailableZoneIds().contains(name) ? ZoneId.of(name) : ZoneId.of("UTC");
    }

    public void add(UUID sender, Instant at, long count) {
        senders.merge(sender, count, Long::sum);
        if (onlySender == null || onlySender.equals(sender)) {
            total += count;
            days.merge(at.atZone(zone).toLocalDate(), count, Long::sum);
        }
    }

    public long total() {
        return total;
    }

    /** 新的一天在前 */
    public List<Day> days() {
        return days.entrySet().stream().map(d -> new Day(d.getKey().toString(), d.getValue())).toList();
    }

    /** 发得多的在前 */
    public List<UUID> senders() {
        return senders.entrySet().stream()
            .sorted(Map.Entry.<UUID, Long>comparingByValue().reversed().thenComparing(Map.Entry.comparingByKey()))
            .map(Map.Entry::getKey).toList();
    }
}
