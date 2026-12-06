package app.chat.mobile.update;

/** 比较自己的版本号和服务器上 latest.json 里的：不用管、可以更新（问一下）、必须更新（挡住 App） */
public final class UpdateDecision {

    public enum Decision { NONE, OPTIONAL, REQUIRED }

    private UpdateDecision() {}

    /**
     * @param currentCode 装着的版本号（versionCode）
     * @param latestCode 服务器上最新的
     * @param minCode 最低还能用的。写得比最新还高时按最新算（不然装了最新版也一直被挡）
     */
    public static Decision decide(int currentCode, int latestCode, int minCode) {
        if (currentCode >= latestCode) {
            return Decision.NONE;
        }
        return currentCode < Math.min(minCode, latestCode) ? Decision.REQUIRED : Decision.OPTIONAL;
    }

    /** 清单拿不到或者坏了（null）就不管：不因为服务器上的文件出错挡住用户 */
    public static Decision decide(int currentCode, UpdateManifest manifest) {
        return manifest == null ? Decision.NONE : decide(currentCode, manifest.versionCode, manifest.minVersionCode);
    }
}
