package app.chat.mobile.share;

import java.io.File;

/**
 * 分享进来的文件在缓存里留多久。大文件由外壳自己传，传到一半断网、传失败了还要从这里重传，所以下一次分享进来时不能全清掉，
 * 只清放了一天以上的（服务器上没传完的上传也只留一天，再久留着也接不上了）。不依赖安卓，可以在电脑上测。
 */
final class SharedFolder {

    static final long KEEP_MS = 24L * 60 * 60 * 1000;

    private SharedFolder() {}

    static void clearOld(File dir, long now) {
        File[] files = dir.listFiles();
        if (files == null) {
            return;
        }
        for (File f : files) {
            if (now - f.lastModified() > KEEP_MS) {
                f.delete();
            }
        }
    }
}
