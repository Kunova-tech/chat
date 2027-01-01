package app.chat.identity;

import java.util.Collection;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

/**
 * chat 的员工和 AIOS 的人怎么对上（ADR-0044）：按邮箱，只算跟着 AIOS 的公司（aios_links）里在职的人，
 * 而且 AIOS 的「工作」答这家公司的商户（aios_links.work）。别家公司、别的商户的人就算邮箱一样也不算。邮箱只在后端和 AIOS 之间用，不给页面。
 */
public interface AiosPeople {

    /** entityId：这家公司跟着 AIOS 的哪个集团或公司。 */
    record Linked(String email, String entityId) {
    }

    /** 这个人的公司跟着 AIOS、他又在职时才有。 */
    Optional<Linked> find(UUID userId);

    /** 给 viewerId 看的：只找他自己公司的人，别家公司的人对不上。小写的邮箱 → 员工。 */
    Map<String, UUID> colleaguesByEmail(UUID viewerId, Collection<String> emails);

    /** 后台给每个人发他自己的提醒用，不分公司；给人看的用 colleaguesByEmail。小写的邮箱 → 员工，对不上的不在里面。 */
    Map<String, UUID> byEmail(Collection<String> emails);
}
