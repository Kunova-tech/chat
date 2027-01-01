package app.chat.identity.internal;

import app.chat.identity.UserDirectory;
import app.chat.identity.UserSummary;
import java.util.Collection;
import java.util.List;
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
    private final DepartmentRepository departments;

    JdbcUserDirectory(UserRepository users, DepartmentRepository departments) {
        this.users = users;
        this.departments = departments;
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
    public boolean isAdmin(UUID userId) {
        return users.findById(userId).map(UserRow::superadmin).orElse(false);
    }

    @Override
    public List<UUID> companyAdmins(UUID companyId) {
        return users.findAdmins(companyId).stream().filter(u -> u.status() == AccountStatus.active).map(UserRow::id).toList();
    }

    @Override
    public Optional<UUID> departmentCompany(UUID departmentId) {
        return departments.companyOf(departmentId);
    }

    @Override
    public java.util.List<UUID> departmentMembers(UUID departmentId) {
        return departments.activeMemberIds(departmentId);
    }

    private static UserSummary summary(UserRow row) {
        return new UserSummary(row.id(), row.displayName(), row.email(), row.locale(), row.companyId(),
            AvatarService.url(row.id(), row.avatarKey()), row.department(), row.departments(), row.phone(),
            CoverService.url(row.id(), row.coverKey()));
    }
}
