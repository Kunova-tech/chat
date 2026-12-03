package app.chat.identity.internal;

import java.time.Instant;
import java.util.UUID;

record UserRow(
    UUID id,
    String email,
    Instant emailVerifiedAt,
    String passwordHash,
    String displayName,
    String locale,
    String theme) {

    boolean verified() {
        return emailVerifiedAt != null;
    }
}
