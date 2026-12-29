package app.chat.identity.internal;

/** 版本号「大版本.功能.修复」，规矩和安装包一样（docs/runbook.md「安装包的版本号怎么定」）。前端 admin/releaseVersion.ts 照着算，两边一起改。 */
record ReleaseVersion(int major, int minor, int patch) {

    static final ReleaseVersion FIRST = new ReleaseVersion(1, 0, 0);

    /** big 加第一段，feature 加第二段，fix 加第三段；后面的归零。 */
    ReleaseVersion next(String level) {
        return switch (level) {
            case "big" -> new ReleaseVersion(major + 1, 0, 0);
            case "feature" -> new ReleaseVersion(major, minor + 1, 0);
            default -> new ReleaseVersion(major, minor, patch + 1);
        };
    }

    @Override
    public String toString() {
        return major + "." + minor + "." + patch;
    }
}
