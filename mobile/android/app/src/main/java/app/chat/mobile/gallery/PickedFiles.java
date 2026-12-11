package app.chat.mobile.gallery;

import android.content.ContentResolver;
import android.content.Context;
import android.database.Cursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import com.getcapacitor.JSObject;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * 原生相册面板里「拍照」拍的、「文件」选的：不在相册列表里，先记在这里给个 id（p1、p2…），
 * 网页再用 readGalleryFile 按 id 一段一段读（和相册里的照片一样）。只在这次打开 App 期间有效，最多记 50 个。
 */
public final class PickedFiles {

    private static final int MAX = 50;
    private static final Map<String, Uri> known = new LinkedHashMap<>();
    private static int next = 1;

    private PickedFiles() {}

    /** 记下一个地址，返回它的 id */
    public static synchronized String remember(Uri uri) {
        String id = GalleryRules.pickedId(next++);
        known.put(id, uri);
        if (known.size() > MAX) {
            known.remove(known.keySet().iterator().next());
        }
        return id;
    }

    public static synchronized Uri get(String id) {
        return known.get(id);
    }

    /** 记下并说明它是什么：{ id, kind, name, type, size, width: 0, height: 0 }（和相册里一项一样） */
    public static JSObject describe(Context context, Uri uri) {
        ContentResolver resolver = context.getContentResolver();
        String name = null;
        long size = -1;
        try (Cursor cursor = resolver.query(uri, new String[] { OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE }, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                if (!cursor.isNull(0)) name = cursor.getString(0);
                if (!cursor.isNull(1)) size = cursor.getLong(1);
            }
        } catch (RuntimeException e) {
            // 有的提供方不让查：用下面的默认值
        }
        if (size <= 0) {
            // 相机刚写完时 SIZE 列不一定更新了：直接量
            try (ParcelFileDescriptor fd = resolver.openFileDescriptor(uri, "r")) {
                size = fd == null ? 0 : fd.getStatSize();
            } catch (Exception e) {
                size = 0;
            }
        }
        String given = resolver.getType(uri);
        boolean video = given != null && given.startsWith("video/");
        boolean image = given != null && given.startsWith("image/");
        String type = given != null ? given : GalleryRules.mimeType(null, name, false);
        if (given == null) {
            image = type.startsWith("image/");
            video = false;
        }
        JSObject item = new JSObject();
        item.put("id", remember(uri));
        item.put("kind", video ? "video" : image ? "image" : "file");
        item.put("name", name == null || name.isEmpty() ? (video ? "video.mp4" : image ? "photo.jpg" : "file") : name);
        item.put("type", type);
        item.put("size", Math.max(0, size));
        item.put("width", 0);
        item.put("height", 0);
        return item;
    }
}
