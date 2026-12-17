package app.chat.conversation;

import java.util.Collection;
import java.util.Map;
import java.util.UUID;

/**
 * 每个人所有会话加起来的未读数，规则和网页、桌面版的角标一样：设成「不通知」的会话不算。
 * 通知模块放进浏览器推送里，iPhone 主屏幕上的图标显示这个数字。
 */
public interface UnreadTotals {

    /** 没有未读的人不在结果里（当 0 用） */
    Map<UUID, Long> totals(Collection<UUID> userIds);
}
