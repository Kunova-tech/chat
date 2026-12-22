package app.chat.mobile.push;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/**
 * 通知栏里最多留多少条。安卓规定一个 App 最多 50 条（前台服务的不算），满了以后新的直接丢掉，不报错：
 * 消息不再提醒，来电也不弹不响。所以到 {@link #KEEP} 条就收掉最旧的，永远给新消息和来电留着位置。
 * 收掉的只是通知，消息和未读数不变。
 */
final class NoticeRules {

    /** 离 50 远一点：系统收通知是异步的，自动分组的汇总通知也占一条 */
    static final int KEEP = 40;

    static final class Notice {
        final String tag;
        final int id;
        final long postedAt;
        /** 来电、通话中、分组汇总不能收 */
        final boolean removable;

        Notice(String tag, int id, long postedAt, boolean removable) {
            this.tag = tag;
            this.id = id;
            this.postedAt = postedAt;
            this.removable = removable;
        }
    }

    private NoticeRules() {
    }

    /** 弹 incomingTag 这条之前要收掉哪些（最旧的先收）；它是替换已有的一条时不占新位置，不用收 */
    static List<Notice> toRemove(List<Notice> showing, String incomingTag) {
        for (Notice notice : showing) {
            if (incomingTag.equals(notice.tag)) {
                return Collections.emptyList();
            }
        }
        int extra = showing.size() + 1 - KEEP;
        if (extra <= 0) {
            return Collections.emptyList();
        }
        List<Notice> old = new ArrayList<>();
        for (Notice notice : showing) {
            if (notice.removable) {
                old.add(notice);
            }
        }
        old.sort((a, b) -> Long.compare(a.postedAt, b.postedAt));
        return new ArrayList<>(old.subList(0, Math.min(extra, old.size())));
    }
}
