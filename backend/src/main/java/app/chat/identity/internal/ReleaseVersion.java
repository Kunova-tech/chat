package app.chat.identity.internal;

import app.chat.identity.internal.ReleaseDtos.Item;
import java.util.List;

/** 版本号「大版本.功能.修复」，规矩和安装包一样（docs/runbook.md「安装包的版本号怎么定」）。前端 admin/releaseVersion.ts 照着算，两边一起改。 */
record ReleaseVersion(int major, int minor, int patch) {

    static final ReleaseVersion FIRST = new ReleaseVersion(1, 0, 0);

    /** 大改版加第一段，有「新增」加第二段，只有优化、修复加第三段；后面的归零。 */
    ReleaseVersion next(List<Item> items, boolean big) {
        if (big) {
            return new ReleaseVersion(major + 1, 0, 0);
        }
        return items.stream().anyMatch(item -> "new".equals(item.tag()))
            ? new ReleaseVersion(major, minor + 1, 0) : new ReleaseVersion(major, minor, patch + 1);
    }

    @Override
    public String toString() {
        return major + "." + minor + "." + patch;
    }
}
