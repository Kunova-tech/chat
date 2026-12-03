package app.chat.identity.internal;

import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
class ConsentRepository {

    private final JdbcClient jdbc;

    ConsentRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    void accept(UUID userId, String policyVersion) {
        jdbc.sql("""
                INSERT INTO consents (id, user_id, policy_version) VALUES (:id, :user, :version)
                ON CONFLICT (user_id, policy_version) DO NOTHING
                """)
            .param("id", UUID.randomUUID())
            .param("user", userId)
            .param("version", policyVersion)
            .update();
    }

    boolean hasAccepted(UUID userId, String policyVersion) {
        return jdbc.sql("SELECT count(*) FROM consents WHERE user_id = :user AND policy_version = :version")
            .param("user", userId)
            .param("version", policyVersion)
            .query(Long.class)
            .single() > 0;
    }
}
