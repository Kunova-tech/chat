package app.chat.mobile.gallery;

import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.Context;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Build;
import android.os.ParcelFileDescriptor;
import android.provider.MediaStore;
import android.util.Base64;
import android.util.Size;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import java.io.ByteArrayOutputStream;
import java.io.FileInputStream;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;

/**
 * 输入框「+」的相册面板：从 MediaStore 读手机里的照片和视频（新的在前）、缩略图、原文件。
 * 原文件按段读回网页（一次读完几十 MB 会撑爆 WebView），和分享进来的文件一样。都要在后台线程调。
 */
public final class MediaGallery {

    private static final Uri FILES = MediaStore.Files.getContentUri("external");
    /** 视频时长的列：安卓 10 起才有常量，老系统上列名也是它 */
    private static final String DURATION = "duration";

    private MediaGallery() {}

    static final String READ_IMAGES = "android.permission.READ_MEDIA_IMAGES";
    static final String READ_VIDEO = "android.permission.READ_MEDIA_VIDEO";
    static final String READ_USER_SELECTED = "android.permission.READ_MEDIA_VISUAL_USER_SELECTED";

    /** 相册权限现在是哪一档：full / partial / denied（见 GalleryRules.access） */
    public static String access(Context context) {
        return GalleryRules.access(
            Build.VERSION.SDK_INT,
            granted(context, READ_IMAGES),
            granted(context, READ_VIDEO),
            granted(context, READ_USER_SELECTED),
            granted(context, android.Manifest.permission.READ_EXTERNAL_STORAGE)
        );
    }

    /** 看系统还肯不肯弹权限窗时用的那一项 */
    public static String firstPermission() {
        return Build.VERSION.SDK_INT >= 33 ? READ_IMAGES : android.Manifest.permission.READ_EXTERNAL_STORAGE;
    }

    /** 要相册权限时一起问的几项：13 起照片、视频两项；14 起再加「只允许选定的照片」；12 和以前是读存储 */
    public static String[] permissionsToAsk() {
        if (Build.VERSION.SDK_INT >= 34) {
            return new String[] { READ_IMAGES, READ_VIDEO, READ_USER_SELECTED };
        }
        if (Build.VERSION.SDK_INT >= 33) {
            return new String[] { READ_IMAGES, READ_VIDEO };
        }
        return new String[] { android.Manifest.permission.READ_EXTERNAL_STORAGE };
    }

    private static boolean granted(Context context, String permission) {
        return androidx.core.content.ContextCompat.checkSelfPermission(context, permission) == android.content.pm.PackageManager.PERMISSION_GRANTED;
    }

    /** 第 offset 个起的 limit 个（照片和视频混在一起，按加进相册的时间新的在前） */
    public static JSObject list(Context context, int offset, int limit) {
        int size = GalleryRules.pageSize(limit);
        String[] projection = {
            MediaStore.Files.FileColumns._ID,
            MediaStore.Files.FileColumns.MEDIA_TYPE,
            MediaStore.MediaColumns.MIME_TYPE,
            MediaStore.MediaColumns.DISPLAY_NAME,
            MediaStore.MediaColumns.SIZE,
            MediaStore.MediaColumns.WIDTH,
            MediaStore.MediaColumns.HEIGHT,
            DURATION,
            MediaStore.MediaColumns.DATE_ADDED,
        };
        String selection = MediaStore.Files.FileColumns.MEDIA_TYPE + " IN ("
            + MediaStore.Files.FileColumns.MEDIA_TYPE_IMAGE + "," + MediaStore.Files.FileColumns.MEDIA_TYPE_VIDEO + ")"
            + " AND " + MediaStore.MediaColumns.SIZE + " > 0";
        String order = MediaStore.MediaColumns.DATE_ADDED + " DESC, " + MediaStore.Files.FileColumns._ID + " DESC";
        JSArray items = new JSArray();
        boolean more = false;
        try (Cursor cursor = context.getContentResolver().query(FILES, projection, selection, null, order)) {
            if (cursor != null && cursor.moveToPosition(Math.max(0, offset))) {
                do {
                    if (items.length() >= size) {
                        more = true;
                        break;
                    }
                    boolean video = cursor.getInt(1) == MediaStore.Files.FileColumns.MEDIA_TYPE_VIDEO;
                    String name = cursor.getString(3);
                    JSObject item = new JSObject();
                    item.put("id", GalleryRules.id(video, cursor.getLong(0)));
                    item.put("kind", video ? "video" : "image");
                    item.put("type", GalleryRules.mimeType(cursor.getString(2), name, video));
                    item.put("name", name == null || name.isEmpty() ? (video ? "video.mp4" : "photo.jpg") : name);
                    item.put("size", cursor.getLong(4));
                    item.put("width", cursor.getInt(5));
                    item.put("height", cursor.getInt(6));
                    if (video && !cursor.isNull(7)) {
                        item.put("durationMs", cursor.getLong(7));
                    }
                    items.put(item);
                } while (cursor.moveToNext());
            }
        } catch (RuntimeException e) {
            // 没权限、存储没挂上：当作没有
        }
        JSObject result = new JSObject();
        result.put("items", items);
        result.put("more", more);
        return result;
    }

    /** 缩略图：边长 size 左右的 JPEG，base64 */
    public static String thumbnail(Context context, String id, int size) throws IOException {
        Bitmap bitmap = thumbnailBitmap(context, id, size);
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        bitmap.compress(Bitmap.CompressFormat.JPEG, 80, out);
        bitmap.recycle();
        return Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
    }

    /** 缩略图（原生面板直接画，不转 base64）：边长 size 左右 */
    public static Bitmap thumbnailBitmap(Context context, String id, int size) throws IOException {
        GalleryRules.Parsed parsed = parse(id);
        int edge = GalleryRules.thumbSize(size);
        ContentResolver resolver = context.getContentResolver();
        Bitmap bitmap;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            bitmap = resolver.loadThumbnail(uri(parsed), new Size(edge, edge), null);
        } else if (parsed.video) {
            bitmap = MediaStore.Video.Thumbnails.getThumbnail(resolver, parsed.mediaId, MediaStore.Video.Thumbnails.MINI_KIND, null);
        } else {
            bitmap = MediaStore.Images.Thumbnails.getThumbnail(resolver, parsed.mediaId, MediaStore.Images.Thumbnails.MINI_KIND, null);
        }
        if (bitmap == null) {
            throw new IOException("no thumbnail");
        }
        return bitmap;
    }

    /** 读原文件的一段，返回 base64；读到头是空串 */
    public static String read(Context context, String id, long offset, int length) throws IOException {
        Uri source = sourceOf(id);
        int size = GalleryRules.chunkSize(length);
        try (
            ParcelFileDescriptor pfd = context.getContentResolver().openFileDescriptor(source, "r");
            FileInputStream in = new FileInputStream(pfd == null ? null : pfd.getFileDescriptor())
        ) {
            // 文件实际多大（不信相册的 SIZE 列，刚截的图那里可能还是写到一半时的）：在结尾或之后读就直接给空串
            long total = pfd == null ? -1 : pfd.getStatSize();
            if (total >= 0 && offset >= total) {
                return "";
            }
            FileChannel channel = in.getChannel();
            channel.position(Math.max(0, offset));
            ByteBuffer buffer = ByteBuffer.allocate(size);
            while (buffer.hasRemaining()) {
                // 读不出东西（-1 是结尾；有的文件在结尾一直给 0）就停，不能在这里一直转（网页会一直等，面板卡在「正在准备 100%」）
                if (channel.read(buffer) <= 0) {
                    break;
                }
            }
            if (buffer.position() == 0) {
                return "";
            }
            return Base64.encodeToString(buffer.array(), 0, buffer.position(), Base64.NO_WRAP);
        } catch (NullPointerException | SecurityException | IllegalArgumentException e) {
            throw new IOException("cannot open");
        }
    }

    /** 相册一项（或原生面板里拍的、选的文件）的地址；id 不认识抛 IOException */
    public static Uri sourceOf(String id) throws IOException {
        if (GalleryRules.isPickedId(id)) {
            // 原生面板里拍的、选的文件（PickedFiles）
            Uri source = PickedFiles.get(id);
            if (source == null) {
                throw new IOException("unknown id");
            }
            return source;
        }
        return uri(parse(id));
    }

    /**
     * 从 offset 开始读相册一项（外壳自己上传时用，见 upload/ShellUpload）。
     * 关掉返回的流时文件描述符一起关
     */
    public static java.io.InputStream open(Context context, String id, long offset) throws IOException {
        Uri source = sourceOf(id);
        ParcelFileDescriptor pfd;
        try {
            pfd = context.getContentResolver().openFileDescriptor(source, "r");
        } catch (SecurityException | IllegalArgumentException e) {
            throw new IOException("cannot open");
        }
        if (pfd == null) {
            throw new IOException("cannot open");
        }
        FileInputStream in = new ParcelFileDescriptor.AutoCloseInputStream(pfd);
        try {
            in.getChannel().position(Math.max(0, offset));
        } catch (IOException e) {
            // 有的提供方给的是管道（云盘里的文件），跳不过去：从头读掉前面的
            byte[] skip = new byte[64 * 1024];
            long left = offset;
            while (left > 0) {
                int n = in.read(skip, 0, (int) Math.min(skip.length, left));
                if (n < 0) {
                    break;
                }
                left -= n;
            }
        }
        return in;
    }

    private static GalleryRules.Parsed parse(String id) throws IOException {
        GalleryRules.Parsed parsed = GalleryRules.parse(id);
        if (parsed == null) {
            throw new IOException("bad id");
        }
        return parsed;
    }

    private static Uri uri(GalleryRules.Parsed parsed) {
        Uri base = parsed.video ? MediaStore.Video.Media.EXTERNAL_CONTENT_URI : MediaStore.Images.Media.EXTERNAL_CONTENT_URI;
        return ContentUris.withAppendedId(base, parsed.mediaId);
    }
}
