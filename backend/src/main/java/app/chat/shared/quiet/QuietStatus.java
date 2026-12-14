package app.chat.shared.quiet;

import java.time.Instant;
import java.util.Collection;
import java.util.Set;
import java.util.UUID;

/**
 * 这些人里谁此刻不想被打扰：在免打扰时间里，或者在日历的专注时间里选了「不推送通知」。
 * 通知模块实现；通话模块用它决定来电响不响铃（窗口照样弹）。
 * 放在 shared 里，是因为通知模块已经听通话的事件，通话再依赖通知会成环。
 */
public interface QuietStatus {

    Set<UUID> quietAt(Collection<UUID> userIds, Instant at);
}
