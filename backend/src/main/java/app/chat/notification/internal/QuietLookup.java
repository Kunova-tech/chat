package app.chat.notification.internal;

import app.chat.calendar.CalendarStatus;
import app.chat.shared.quiet.QuietStatus;
import java.time.Instant;
import java.util.Collection;
import java.util.HashSet;
import java.util.Set;
import java.util.UUID;
import org.springframework.stereotype.Component;

/** 谁此刻在免打扰时间里，或者在专注时间里选了「不推送通知」。推送消息和来电响铃都按它算 */
@Component
class QuietLookup implements QuietStatus {

    private final NotificationRepository repository;
    private final CalendarStatus calendar;

    QuietLookup(NotificationRepository repository, CalendarStatus calendar) {
        this.repository = repository;
        this.calendar = calendar;
    }

    @Override
    public Set<UUID> quietAt(Collection<UUID> userIds, Instant at) {
        var result = new HashSet<UUID>();
        if (userIds.isEmpty()) {
            return result;
        }
        var quiet = repository.quietHours(userIds);
        for (var userId : userIds) {
            if (quiet.getOrDefault(userId, QuietHours.DEFAULT).quietAt(at)) {
                result.add(userId);
            }
        }
        var rest = new HashSet<>(userIds);
        rest.removeAll(result);
        if (!rest.isEmpty()) {
            result.addAll(calendar.mutedAt(rest, at));
        }
        return result;
    }
}
