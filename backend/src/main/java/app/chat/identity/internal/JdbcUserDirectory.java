package app.chat.identity.internal;

import app.chat.identity.UserDirectory;
import app.chat.identity.UserSummary;
import java.util.Collection;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.springframework.stereotype.Component;

@Component
class JdbcUserDirectory implements UserDirectory {

    private final UserRepository users;

    JdbcUserDirectory(UserRepository users) {
        this.users = users;
    }

    @Override
    public Optional<UserSummary> find(UUID userId) {
        return users.findById(userId).map(JdbcUserDirectory::summary);
    }

    @Override
    public Map<UUID, UserSummary> findAll(Collection<UUID> userIds) {
        return users.findAll(userIds).stream()
            .map(JdbcUserDirectory::summary)
            .collect(Collectors.toMap(UserSummary::id, Function.identity()));
    }

    @Override
    public Set<UUID> activeAmong(Collection<UUID> userIds) {
        return users.activeAmong(userIds);
    }

    @Override
    public Set<UUID> colleagueIds(UUID viewer) {
        return users.colleagueIds(viewer);
    }

    @Override
    public Set<UUID> colleaguesAmong(UUID viewer, Collection<UUID> userIds) {
        return users.colleaguesAmong(viewer, userIds);
    }

    @Override
    public java.util.List<UserSummary> searchColleagues(UUID viewer, String query, int limit) {
        return users.searchColleagues(viewer, query, limit).stream().map(JdbcUserDirectory::summary).toList();
    }

    @Override
    public boolean sameCompany(UUID a, UUID b) {
        return users.sameCompany(a, b);
    }

    @Override
    public Set<UUID> sharingReadReceipts(Collection<UUID> userIds) {
        return users.sharingReadReceipts(userIds);
    }

    @Override
    public boolean isAdmin(UUID userId) {
        return users.findById(userId).map(UserRow::superadmin).orElse(false);
    }

    private static UserSummary summary(UserRow row) {
        return new UserSummary(row.id(), row.displayName(), row.email(), row.locale(), row.companyId(),
            AvatarService.url(row.id(), row.avatarKey()), row.department(), row.phone());
    }
}
