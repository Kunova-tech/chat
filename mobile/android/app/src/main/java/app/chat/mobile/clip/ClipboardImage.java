package app.chat.mobile.clip;

import android.content.ClipData;
import android.content.ClipDescription;
import android.content.ClipboardManager;
import android.content.ContentResolver;
import android.content.Context;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;
import android.util.Base64;
import app.chat.mobile.share.SharedItems;
import com.getcapacitor.JSObject;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.util.UUID;

/**
 * 别的 App 复制的图片（ADR-0020 外壳）。安卓的输入框剪贴板里只有图片时长按不给「粘贴」，网页就在输入框上方给一条「粘贴图片」：
 * <ul>
 *   <li>{@link #peek}：只看剪贴板说明（有没有图片、什么时候复制的），不读内容。安卓 12 起读内容会弹「已粘贴」提示，看说明不会；</li>
 *   <li>{@link #take}：用户点了才读，把图片复制到缓存，网页再按段读（{@link #read}）。</li>
 * </ul>
 * 剪贴板只能在 App 在前台、有焦点时读（安卓 10 起），网页在输入框获得焦点、回到 App 时来问。
 */
public final class ClipboardImage {

    public static final int MAX_CHUNK = 512 * 1024;

    private ClipboardImage() {}

    /** { image: 有没有图片, stamp: 复制的时间（毫秒，网页用来认「还是那一张」） } */
    public static JSObject peek(Context context) {
        JSObject result = new JSObject();
        boolean image = false;
        long stamp = 0;
        ClipboardManager clipboard = context.getSystemService(ClipboardManager.class);
        if (clipboard != null) {
            try {
                ClipDescription description = clipboard.getPrimaryClipDescription();
                if (description != null) {
                    image = ClipRules.hasImageType(types(description));
                    stamp = description.getTimestamp();
                }
            } catch (RuntimeException e) {
                // 没焦点、被系统拦了：当没有
            }
        }
        result.put("image", image);
        result.put("stamp", stamp);
        return result;
    }

    /**
     * 读剪贴板里的第一张图片，复制到缓存：{ found: true, id, name, type, size }；没有图片、读不了是 { found: false }，
     * 太大是 { found: false, tooLarge: true }。要在后台线程调。
     */
    public static JSObject take(Context context) {
        JSObject none = new JSObject();
        none.put("found", false);
        ClipboardManager clipboard = context.getSystemService(ClipboardManager.class);
        if (clipboard == null) {
            return none;
        }
        ClipData clip;
        try {
            clip = clipboard.getPrimaryClip();
        } catch (RuntimeException e) {
            return none;
        }
        if (clip == null) {
            return none;
        }
        ContentResolver resolver = context.getContentResolver();
        File dir = folder(context);
        clear(dir);
        for (int i = 0; i < clip.getItemCount(); i++) {
            Uri uri = clip.getItemAt(i).getUri();
            // 只认别的 App 正经交过来的 content:// 地址（和分享一样，见 SharedItems.safeSource）
            if (uri == null || !SharedItems.safeSource(uri.getScheme(), uri.getAuthority(), context.getPackageName())) {
                continue;
            }
            String type;
            try {
                type = resolver.getType(uri);
            } catch (RuntimeException e) {
                type = null;
            }
            // 有的 App 的地址查不到类型：用剪贴板说明里写的
            if (type == null) {
                type = ClipRules.firstImageType(described(clip));
            }
            if (!ClipRules.isImage(type)) {
                continue;
            }
            String id = UUID.randomUUID().toString();
            File target = new File(dir, id);
            try {
                long copied = copy(resolver, uri, target, SharedItems.MAX_FILE_BYTES);
                if (copied < 0) {
                    JSObject tooLarge = new JSObject();
                    tooLarge.put("found", false);
                    tooLarge.put("tooLarge", true);
                    return tooLarge;
                }
                JSObject found = new JSObject();
                found.put("found", true);
                found.put("id", id);
                found.put("name", ClipRules.fileName(displayName(resolver, uri), type));
                found.put("type", type);
                found.put("size", copied);
                return found;
            } catch (IOException | SecurityException e) {
                // 复制的 App 没给读权限、文件已经删了：试下一项
                target.delete();
            }
        }
        return none;
    }

    /** 读缓存里那张图的一段，返回 base64；读到头返回空串 */
    public static String read(Context context, String id, long offset, int length) throws IOException {
        if (id == null || !id.matches("[0-9a-f-]{36}")) {
            throw new IOException("bad id");
        }
        File file = new File(folder(context), id);
        int size = Math.max(0, Math.min(length, MAX_CHUNK));
        try (RandomAccessFile raf = new RandomAccessFile(file, "r")) {
            if (offset >= raf.length()) {
                return "";
            }
            raf.seek(offset);
            byte[] buffer = new byte[(int) Math.min(size, raf.length() - offset)];
            raf.readFully(buffer);
            return Base64.encodeToString(buffer, Base64.NO_WRAP);
        }
    }

    private static String[] types(ClipDescription description) {
        String[] types = new String[description.getMimeTypeCount()];
        for (int i = 0; i < types.length; i++) {
            types[i] = description.getMimeType(i);
        }
        return types;
    }

    private static String[] described(ClipData clip) {
        ClipDescription description = clip.getDescription();
        return description == null ? new String[0] : types(description);
    }

    private static String displayName(ContentResolver resolver, Uri uri) {
        try (Cursor cursor = resolver.query(uri, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                int index = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (index >= 0) {
                    return cursor.getString(index);
                }
            }
        } catch (RuntimeException e) {
            // 有的 App 给的地址不支持查询：没名字，按类型起一个
        }
        return null;
    }

    /** 复制，超过 limit 就停下删掉，返回 -1 */
    private static long copy(ContentResolver resolver, Uri uri, File target, long limit) throws IOException {
        long total = 0;
        try (InputStream in = resolver.openInputStream(uri); OutputStream out = new FileOutputStream(target)) {
            if (in == null) {
                throw new IOException("no stream");
            }
            byte[] buffer = new byte[64 * 1024];
            int n;
            while ((n = in.read(buffer)) > 0) {
                total += n;
                if (total > limit) {
                    out.close();
                    target.delete();
                    return -1;
                }
                out.write(buffer, 0, n);
            }
        }
        return total;
    }

    private static File folder(Context context) {
        File dir = new File(context.getCacheDir(), "clipboard");
        if (!dir.exists()) {
            dir.mkdirs();
        }
        return dir;
    }

    /** 一次只留一张：读新的之前删掉上一张 */
    private static void clear(File dir) {
        File[] old = dir.listFiles();
        if (old == null) {
            return;
        }
        for (File f : old) {
            f.delete();
        }
    }
}
