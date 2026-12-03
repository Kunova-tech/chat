package app.chat.identity.internal;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.OffsetDateTime;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
class UserRepository {

    private static final String COLUMNS =
        "id, email, email_verified_at, password_hash, display_name, locale, theme";

    private final JdbcClient jdbc;

    UserRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    Optional<UserRow> findByEmail(String email) {
        return jdbc.sql("SELECT " + COLUMNS + " FROM users WHERE email = :email")
            .param("email", email)
            .query(UserRepository::map)
            .optional();
    }

    Optional<UserRow> findById(UUID id) {
        return jdbc.sql("SELECT " + COLUMNS + " FROM users WHERE id = :id")
            .param("id", id)
            .query(UserRepository::map)
            .optional();
    }

    List<UserRow> findAll(Collection<UUID> ids) {
        if (ids.isEmpty()) {
            return List.of();
        }
        return jdbc.sql("SELECT " + COLUMNS + " FROM users WHERE id IN (:ids)")
            .param("ids", ids)
            .query(UserRepository::map)
            .list();
    }

    UUID insert(String email, String passwordHash, String displayName, String locale) {
        var id = UUID.randomUUID();
        jdbc.sql("""
                INSERT INTO users (id, email, password_hash, display_name, locale)
                VALUES (:id, :email, :hash, :name, :locale)
                """)
            .param("id", id)
            .param("email", email)
            .param("hash", passwordHash)
            .param("name", displayName)
            .param("locale", locale)
            .update();
        return id;
    }

    void markVerified(UUID id) {
        jdbc.sql("""
                UPDATE users SET email_verified_at = coalesce(email_verified_at, now()), updated_at = now()
                WHERE id = :id
                """)
            .param("id", id)
            .update();
    }

    void updatePassword(UUID id, String passwordHash) {
        jdbc.sql("UPDATE users SET password_hash = :hash, updated_at = now() WHERE id = :id")
            .param("id", id)
            .param("hash", passwordHash)
            .update();
    }

    void updateProfile(UUID id, String displayName, String locale, String theme) {
        jdbc.sql("""
                UPDATE users SET display_name = :name, locale = :locale, theme = :theme, updated_at = now()
                WHERE id = :id
                """)
            .param("id", id)
            .param("name", displayName)
            .param("locale", locale)
            .param("theme", theme)
            .update();
    }

    private static UserRow map(ResultSet rs, int row) throws SQLException {
        var verified = rs.getObject("email_verified_at", OffsetDateTime.class);
        return new UserRow(
            rs.getObject("id", UUID.class),
            rs.getString("email"),
            verified == null ? null : verified.toInstant(),
            rs.getString("password_hash"),
            rs.getString("display_name"),
            rs.getString("locale"),
            rs.getString("theme"));
    }
}
