package app.chat.identity;

import java.util.Map;
import java.util.Set;
import java.util.UUID;

/** 按 id 查发布过的更新内容（动态模块列表里显示用）。 */
public interface ReleaseLookup {

    /** title、titleEn 是第一条的标题（titleEn 没写是 null）；count 一共几条。 */
    record Brief(UUID id, String version, String title, String titleEn, int count) {
    }

    /** 没有的、还是草稿的不在结果里。 */
    Map<UUID, Brief> briefs(Set<UUID> ids);
}
