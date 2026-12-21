package app.chat.file.internal;

import app.chat.identity.UserDirectory;
import app.chat.shared.web.ApiException;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * 管理后台的「空间」页（ADR-0029）：这家公司每个人的个人网盘、每个团队的频道文件各用了多少，用得最满的在前。
 * 只算网盘和频道文件（含回收站和旧版本），聊天里发的文件不算。只有公司管理员能看，只看自己公司。
 */
@Service
class DriveAdmin {

    /** 到这么满算「快满了」 */
    static final double NEARLY_FULL = 0.9;
    static final int MAX_ROWS = 2000;

    /**
     * 一行：type 是 user 或 team；detail 是部门名（个人）；channels 是频道数（团队）；custom 是管理员单独调过；
     * avatarUrl 是个人的头像照片地址（没有照片、团队是 null，团队图标前端从团队名单里拿）
     */
    record UsageEntry(String type, UUID id, String name, String detail, int channels, long used, long quota,
                      boolean custom, String avatarUrl) {
    }

    /** personal、channel 是一共用了多少；trashAndVersions 是其中回收站和旧版本占的 */
    record AdminUsage(long personal, int people, int peopleNearlyFull, long channel, int teams, int teamsNearlyFull,
                      long trashAndVersions, double nearlyFull, List<UsageEntry> rows) {
    }

    private final DriveService service;
    private final DriveVersionRepository versions;
    private final UserDirectory directory;

    DriveAdmin(DriveService service, DriveVersionRepository versions, UserDirectory directory) {
        this.service = service;
        this.versions = versions;
        this.directory = directory;
    }

    @Transactional(readOnly = true)
    AdminUsage usage(UUID adminId) {
        if (!directory.isAdmin(adminId)) {
            throw ApiException.forbidden();
        }
        var admin = directory.find(adminId).orElseThrow(ApiException::forbidden);
        boolean english = admin.locale() != null && admin.locale().startsWith("en");
        var rows = new ArrayList<UsageEntry>();
        long personal = 0;
        long channel = 0;
        int peopleFull = 0;
        int teamsFull = 0;
        var people = versions.people(admin.companyId(), english);
        var faces = directory.findAll(people.stream().map(DriveVersionRepository.UsageRow::id).toList());
        for (var p : people) {
            long quota = p.quota() == null ? service.defaultQuota() : p.quota();
            personal += p.used();
            if (full(p.used(), quota)) {
                peopleFull++;
            }
            var face = faces.get(p.id());
            rows.add(new UsageEntry("user", p.id(), p.name(), p.detail(), 0, p.used(), quota, p.quota() != null,
                face == null ? null : face.avatarUrl()));
        }
        var teams = versions.teams(admin.companyId());
        for (var t : teams) {
            long quota = t.quota() == null ? service.defaultTeamQuota() : t.quota();
            channel += t.used();
            if (full(t.used(), quota)) {
                teamsFull++;
            }
            rows.add(new UsageEntry("team", t.id(), t.name(), null, t.channels(), t.used(), quota, t.quota() != null, null));
        }
        rows.sort(Comparator.comparingDouble((UsageEntry e) -> ratio(e.used(), e.quota())).reversed()
            .thenComparing(Comparator.comparingLong(UsageEntry::used).reversed())
            .thenComparing(e -> e.name() == null ? "" : e.name()));
        var shown = rows.size() > MAX_ROWS ? rows.subList(0, MAX_ROWS) : rows;
        return new AdminUsage(personal, people.size(), peopleFull, channel, teams.size(), teamsFull,
            versions.trashAndVersions(admin.companyId()), NEARLY_FULL, List.copyOf(shown));
    }

    private static boolean full(long used, long quota) {
        return ratio(used, quota) >= NEARLY_FULL;
    }

    private static double ratio(long used, long quota) {
        if (quota <= 0) {
            return used > 0 ? 1 : 0;
        }
        return (double) used / quota;
    }
}
