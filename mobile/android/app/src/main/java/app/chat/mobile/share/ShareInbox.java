package app.chat.mobile.share;

import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.provider.OpenableColumns;
import android.util.Base64;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

/**
 * 分享进来的东西先放在这里，等网页的 /share 页来取。
 * 文件先复制到 App 自己的缓存目录（分享方给的读权限跟着 Activity，不一定撑到网页来读），网页再一块一块读（一次读完几十 MB 会撑爆 WebView）。
 * 下一次分享进来时清掉上一次的缓存。
 */
public final class ShareInbox {

    /** 网页每次读多少（base64 前） */
    public static final int MAX_CHUNK = 512 * 1024;

    private static String pendingText;
    private static List<SharedItems.Candidate> pendingFiles = new ArrayList<>();
    private static boolean pending = false;
    /** 上次取走的结果：网页说用完了（finish）之前再来取还给这一份，页面中途刷新（比如悄悄换新版本）也不丢 */
    private static JSObject taken;

    private ShareInbox() {}

    public static boolean isShare(Intent intent) {
        String action = intent.getAction();
        return Intent.ACTION_SEND.equals(action) || Intent.ACTION_SEND_MULTIPLE.equals(action);
    }

    /** 收下分享的 intent（还不复制，只记下地址和名字） */
    public static synchronized void receive(Context context, Intent intent) {
        List<Uri> uris = new ArrayList<>();
        if (Intent.ACTION_SEND_MULTIPLE.equals(intent.getAction())) {
            List<Uri> list = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                ? intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri.class)
                : intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
            if (list != null) {
                uris.addAll(list);
            }
        } else {
            Uri uri = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                ? intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri.class)
                : intent.getParcelableExtra(Intent.EXTRA_STREAM);
            if (uri != null) {
                uris.add(uri);
            }
        }
        ContentResolver resolver = context.getContentResolver();
        List<SharedItems.Candidate> files = new ArrayList<>();
        for (Uri uri : uris) {
            if (!SharedItems.safeSource(uri.getScheme(), uri.getAuthority(), context.getPackageName())) {
                // 不是别的 App 正经交过来的文件（见 SharedItems.safeSource）：当作没分享
                continue;
            }
            files.add(describe(resolver, uri));
        }
        CharSequence text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
        String subject = intent.getStringExtra(Intent.EXTRA_SUBJECT);
        // 浏览器分享链接时标题在 SUBJECT、链接在 TEXT：拼成一条
        String combined = text == null ? null : (subject != null && !text.toString().contains(subject) ? subject + "\n" + text : text.toString());
        pendingText = combined;
        pendingFiles = files;
        pending = true;
        taken = null;
    }

    private static SharedItems.Candidate describe(ContentResolver resolver, Uri uri) {
        String name = null;
        long size = -1;
        try (Cursor cursor = resolver.query(uri, new String[] { OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE }, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                int nameIndex = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                int sizeIndex = cursor.getColumnIndex(OpenableColumns.SIZE);
                if (nameIndex >= 0) {
                    name = cursor.getString(nameIndex);
                }
                if (sizeIndex >= 0 && !cursor.isNull(sizeIndex)) {
                    size = cursor.getLong(sizeIndex);
                }
            }
        } catch (RuntimeException e) {
            // 有的 App 给的地址不支持查询：用地址最后一段当名字
        }
        if (name == null || name.isEmpty()) {
            String last = uri.getLastPathSegment();
            name = last == null || last.isEmpty() ? "file" : last;
        }
        String type = resolver.getType(uri);
        return new SharedItems.Candidate(uri.toString(), name, type == null ? "application/octet-stream" : type, size);
    }

    /**
     * 网页来取：复制文件到缓存，返回 { items, tooLarge, failed, ignored }。finish 之前再取还是这一份。
     * 要在后台线程调（复制可能要几秒）。
     */
    public static JSObject take(Context context, long given) {
        String text;
        List<SharedItems.Candidate> candidates;
        synchronized (ShareInbox.class) {
            if (!pending) {
                return taken != null ? taken : result(new JSArray(), new ArrayList<>(), new ArrayList<>(), 0);
            }
            text = pendingText;
            candidates = pendingFiles;
            pendingText = null;
            pendingFiles = new ArrayList<>();
            pending = false;
        }
        File dir = folder(context);
        clear(dir);
        SharedItems.Plan plan = SharedItems.plan(text, candidates, given);
        JSArray items = new JSArray();
        if (plan.text != null) {
            JSObject item = new JSObject();
            item.put("kind", "text");
            item.put("text", plan.text);
            items.put(item);
        }
        List<String> tooLarge = new ArrayList<>(plan.tooLarge);
        List<String> failed = new ArrayList<>();
        ContentResolver resolver = context.getContentResolver();
        for (SharedItems.Candidate c : plan.files) {
            String id = UUID.randomUUID().toString();
            File target = new File(dir, id);
            try {
                long copied = copy(resolver, Uri.parse(c.uri), target, SharedItems.limitFor(c.type, given));
                if (copied < 0) {
                    tooLarge.add(c.name);
                    continue;
                }
                JSObject item = new JSObject();
                item.put("kind", "file");
                item.put("id", id);
                item.put("name", c.name);
                item.put("type", c.type);
                item.put("size", copied);
                items.put(item);
            } catch (IOException | SecurityException e) {
                // 分享方没给读权限、文件被删了：告诉网页，不要悄悄丢掉
                target.delete();
                failed.add(c.name);
            }
        }
        JSObject done = result(items, tooLarge, failed, plan.ignored);
        synchronized (ShareInbox.class) {
            // 复制期间又分享进来一次：这份已经过时，不留着
            if (!pending) {
                taken = done;
            }
        }
        return done;
    }

    /**
     * 网页把分享的东西放进输入框了：以后再取是空的。缓存里的文件先留着：大文件由外壳自己上传（{@link #open}），
     * 这时可能还在传、传失败了还要重传；下一次分享进来时（take）再删
     */
    public static void finish(Context context) {
        synchronized (ShareInbox.class) {
            if (pending) {
                return;
            }
            taken = null;
        }
    }

    /** 从 offset 开始读缓存里的一个文件（外壳自己上传时用，见 upload/ShellUpload） */
    public static InputStream open(Context context, String id, long offset) throws IOException {
        if (id == null || !id.matches("[0-9a-f-]{36}")) {
            throw new IOException("bad id");
        }
        java.io.FileInputStream in = new java.io.FileInputStream(new File(folder(context), id));
        in.getChannel().position(Math.max(0, offset));
        return in;
    }

    /** 缓存里一个文件的地址（外壳压视频时用，见 compress/VideoCompressor）；id 不对返回 null */
    public static Uri uri(Context context, String id) {
        if (id == null || !id.matches("[0-9a-f-]{36}")) {
            return null;
        }
        File file = new File(folder(context), id);
        return file.isFile() ? Uri.fromFile(file) : null;
    }

    private static JSObject result(JSArray items, List<String> tooLarge, List<String> failed, int ignored) {
        JSObject result = new JSObject();
        result.put("items", items);
        result.put("tooLarge", new JSArray(tooLarge));
        result.put("failed", new JSArray(failed));
        result.put("ignored", ignored);
        return result;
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

    /** 读缓存里一个文件的一段，返回 base64；id 不对或者读到头返回空串 */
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

    private static File folder(Context context) {
        File dir = new File(context.getCacheDir(), "share");
        if (!dir.exists()) {
            dir.mkdirs();
        }
        return dir;
    }

    private static void clear(File dir) {
        File[] old = dir.listFiles();
        if (old != null) {
            for (File f : old) {
                f.delete();
            }
        }
    }
}
