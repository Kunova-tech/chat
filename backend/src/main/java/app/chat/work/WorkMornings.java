package app.chat.work;

import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/** 每天早上的工作提醒：什么时候发、发给谁由通知模块定，这里只回答「有哪些要留意」。 */
public interface WorkMornings {

    record Late(String name, int late) {
    }

    /** kind：leave 离职、move 换部门；on 是哪一天（yyyy-MM-dd）。 */
    record Going(String name, String kind, String on) {
    }

    /** 自己超时的、今天到期的、明天到期的各几项（只有一项时带标题）；team 是他的人里谁超时了，going 是谁快走了还有工作没交接。 */
    record Morning(int late, int today, int tomorrow, String title, UUID itemId, List<Late> team, List<Going> going) {
    }

    /** 有「工作」这一格的人。 */
    Set<UUID> people();

    /** 现在要留意的；没有要提醒的人不在里面。AIOS 连不上时抛异常，过一会儿再来。 */
    Map<UUID, Morning> now();
}
