package app.chat.identity.internal;

import app.chat.identity.AiosPeople;
import java.util.Collection;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

@Component
class JdbcAiosPeople implements AiosPeople {

    private static final String LINKED = """
         FROM users u
         JOIN companies c ON c.id = u.company_id AND c.disabled_at IS NULL
         JOIN aios_links l ON l.company_id = u.company_id AND l.work
        WHERE u.status = 'active'
        """;

    private final JdbcClient jdbc;

    JdbcAiosPeople(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    @Override
    public Optional<Linked> find(UUID userId) {
        return jdbc.sql("SELECT u.email, l.entity_id" + LINKED + " AND u.id = :id AND u.email IS NOT NULL").param("id", userId)
            .query((rs, row) -> new Linked(rs.getString("email"), rs.getString("entity_id"))).optional();
    }

    @Override
    public Map<String, UUID> byEmail(Collection<String> emails) {
        return byEmail(emails, null);
    }

    @Override
    public Map<String, UUID> colleaguesByEmail(UUID viewerId, Collection<String> emails) {
        return byEmail(emails, Objects.requireNonNull(viewerId));
    }

    private Map<String, UUID> byEmail(Collection<String> emails, UUID viewerId) {
        var wanted = emails.stream().filter(Objects::nonNull).map(e -> e.strip().toLowerCase(Locale.ROOT)).distinct().toList();
        var found = new HashMap<String, UUID>();
        if (!wanted.isEmpty()) {
            var sql = "SELECT u.id, lower(u.email) AS email" + LINKED + " AND lower(u.email) IN (:emails)"
                + (viewerId == null ? "" : " AND u.company_id = (SELECT company_id FROM users WHERE id = :viewer)");
            jdbc.sql(sql).param("emails", wanted).param("viewer", viewerId)
                .query(rs -> {
                    found.put(rs.getString("email"), rs.getObject("id", UUID.class));
                });
        }
        return found;
    }
}
