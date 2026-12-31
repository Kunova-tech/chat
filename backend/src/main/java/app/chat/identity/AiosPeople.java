package app.chat.identity;

import java.util.Collection;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

/**
 * chat 的员工和 AIOS 的人怎么对上（ADR-0044）：按邮箱，只算跟着 AIOS 的公司（aios_links）里在职的人。
 * 别家公司的人就算邮箱一样也不算。邮箱只在后端和 AIOS 之间用，不给页面。
 */
public interface AiosPeople {

    /** entityId：这家公司跟着 AIOS 的哪个集团或公司。 */
    record Linked(String email, String entityId) {
    }

    /** 这个人的公司跟着 AIOS、他又在职时才有。 */
    Optional<Linked> find(UUID userId);

    /** 小写的邮箱 → 员工。对不上的不在里面。 */
    Map<String, UUID> byEmail(Collection<String> emails);
}
