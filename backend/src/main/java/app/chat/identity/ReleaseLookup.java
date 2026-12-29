package app.chat.identity;

import java.util.Map;
import java.util.Set;
import java.util.UUID;

/** 按 id 查发布过的更新内容（弹通知用）。 */
public interface ReleaseLookup {

    /** titleEn：英文没写全（标题和正文都要有）是 null。 */
    record Brief(UUID id, String version, String title, String titleEn) {
    }

    /** 没有的、还是草稿的不在结果里。 */
    Map<UUID, Brief> briefs(Set<UUID> ids);
}
