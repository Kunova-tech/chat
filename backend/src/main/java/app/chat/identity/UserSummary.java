package app.chat.identity;

import java.util.UUID;

public record UserSummary(UUID id, String displayName, String email, String locale) {
}
