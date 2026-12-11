package app.chat.mobile.upload;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * 外壳自己把手机上的文件分片传到后端（/api/uploads/{id}），像 Teams 那样一边从存储读一边传，
 * 不经过网页、不进 WebView 的内存，所以 2 GB 的视频也行。上传由网页开始（POST /api/uploads 拿到 id），
 * 传完也由网页拿 id 发到会话；这里只管中间一块块 PUT。
 *
 * <p>只往外壳打开的网站（Bridge.getServerUrl）传，地址由这里拼，网页给不了别的地址。
 * 登录状态用 WebView 的 Cookie（由调用方经 {@link Auth} 给）。不依赖安卓，可以在电脑上测。
 * 日志不记地址、Cookie 和文件名。
 */
public final class ShellUpload {

    /** 从 offset 开始读这个文件 */
    public interface Source {
        InputStream open(long offset) throws IOException;
    }

    /** 每个请求带的 Cookie 和防伪令牌（每次现取：WebView 里的登录可能刚续过） */
    public interface Auth {
        String cookies();

        String csrfToken();
    }

    public interface Progress {
        void received(long bytes);
    }

    /** 等一会儿（测试里换成马上） */
    public interface Sleeper {
        void sleep(long millis) throws InterruptedException;
    }

    /** 没传成：code 是后端的错误码，或者 aborted / network / read_failed / bad_upload */
    public static final class Failure extends Exception {
        public final String code;

        public Failure(String code) {
            super(code);
            this.code = code;
        }
    }

    private static final int CONNECT_TIMEOUT = 15_000;
    /** 比代理的 60 秒长一点：卡住了就当失败，重试时换小一点的块 */
    private static final int READ_TIMEOUT = 90_000;

    private static final class Running {
        volatile boolean cancelled;
        volatile HttpURLConnection connection;
    }

    private static final Map<String, Running> running = new ConcurrentHashMap<>();

    private ShellUpload() {}

    /** 不传了：正在传的那一块马上断开，run 抛 Failure("aborted") */
    public static void cancel(String uploadId) {
        Running r = uploadId == null ? null : running.get(uploadId);
        if (r != null) {
            r.cancelled = true;
            HttpURLConnection c = r.connection;
            if (c != null) {
                c.disconnect();
            }
        }
    }

    /**
     * 从后端已经收到的地方（开始时是 0）一块块传到 size，返回收到的字节数。在后台线程里调。
     * 断网等可以再试的错误按 {@link UploadPlan#waitAfter} 等一下，问后端收到哪了再接着传
     */
    public static long run(String baseUrl, String uploadId, long size, Source source, Auth auth, Progress progress,
                           Sleeper sleeper) throws Failure {
        if (UploadPlan.statusUrl(baseUrl, uploadId) == null || size <= 0) {
            throw new Failure("bad_upload");
        }
        Running self = new Running();
        if (running.putIfAbsent(uploadId, self) != null) {
            throw new Failure("bad_upload");
        }
        InputStream in = null;
        try {
            long received = 0;
            long position = 0;
            int chunk = UploadPlan.FIRST_CHUNK;
            int failures = 0;
            byte[] buffer = new byte[UploadPlan.MAX_CHUNK];
            while (received < size) {
                if (self.cancelled) {
                    throw new Failure("aborted");
                }
                if (in == null || position != received) {
                    close(in);
                    in = null;
                    try {
                        in = source.open(received);
                    } catch (IOException | RuntimeException e) {
                        throw new Failure("read_failed");
                    }
                    position = received;
                }
                int want = (int) Math.min(chunk, size - received);
                int n;
                try {
                    n = readFully(in, buffer, want);
                } catch (IOException e) {
                    throw new Failure("read_failed");
                }
                if (n <= 0) {
                    // 文件比说的小（被改了、删了）
                    throw new Failure("read_failed");
                }
                position += n;
                long started = System.nanoTime();
                int status;
                String body;
                try {
                    Reply reply = send("PUT", UploadPlan.partUrl(baseUrl, uploadId, received), buffer, n, auth, self);
                    status = reply.status;
                    body = reply.body;
                } catch (IOException e) {
                    if (self.cancelled) {
                        throw new Failure("aborted");
                    }
                    status = 0;
                    body = null;
                }
                if (status == 200) {
                    long got = UploadPlan.received(body);
                    if (got < 0) {
                        throw new Failure("network");
                    }
                    received = got;
                    failures = 0;
                    chunk = UploadPlan.nextChunk(chunk, (System.nanoTime() - started) / 1e9);
                    progress.received(received);
                    continue;
                }
                if (!UploadPlan.retryable(status)) {
                    String code = UploadPlan.code(body);
                    throw new Failure(code != null ? code : "http_" + status);
                }
                long wait = UploadPlan.waitAfter(failures++);
                if (wait < 0) {
                    throw new Failure("network");
                }
                chunk = UploadPlan.afterFailure(chunk);
                try {
                    sleeper.sleep(wait);
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                    throw new Failure("aborted");
                }
                if (self.cancelled) {
                    throw new Failure("aborted");
                }
                // 那一块可能其实收到了（只是回应丢了）：问一下收到哪了；问不到就按原来的再传一次
                try {
                    Reply reply = send("GET", UploadPlan.statusUrl(baseUrl, uploadId), null, 0, auth, self);
                    long got = reply.status == 200 ? UploadPlan.received(reply.body) : -1;
                    if (got >= 0) {
                        received = got;
                    } else if (reply.status == 404) {
                        throw new Failure("upload_not_found");
                    }
                } catch (IOException e) {
                    // 还是没网：下一轮再试
                }
            }
            return received;
        } finally {
            close(in);
            running.remove(uploadId, self);
        }
    }

    private static final class Reply {
        final int status;
        final String body;

        Reply(int status, String body) {
            this.status = status;
            this.body = body;
        }
    }

    private static Reply send(String method, String url, byte[] body, int length, Auth auth, Running self)
        throws IOException {
        HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
        self.connection = connection;
        try {
            connection.setRequestMethod(method);
            connection.setConnectTimeout(CONNECT_TIMEOUT);
            connection.setReadTimeout(READ_TIMEOUT);
            connection.setInstanceFollowRedirects(false);
            connection.setUseCaches(false);
            String cookies = auth.cookies();
            if (cookies != null && !cookies.isEmpty()) {
                connection.setRequestProperty("Cookie", cookies);
            }
            String token = auth.csrfToken();
            if (token != null) {
                connection.setRequestProperty("X-XSRF-TOKEN", token);
            }
            if (body != null) {
                connection.setDoOutput(true);
                connection.setRequestProperty("Content-Type", "application/octet-stream");
                connection.setFixedLengthStreamingMode(length);
                try (OutputStream out = connection.getOutputStream()) {
                    out.write(body, 0, length);
                }
            }
            int status = connection.getResponseCode();
            InputStream stream = status >= 400 ? connection.getErrorStream() : connection.getInputStream();
            return new Reply(status, read(stream));
        } finally {
            self.connection = null;
            connection.disconnect();
        }
    }

    private static String read(InputStream in) throws IOException {
        if (in == null) {
            return null;
        }
        try (InputStream s = in) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] b = new byte[8192];
            int n;
            // 回应都很短；最多读 64 KB，多了不要
            while ((n = s.read(b)) > 0 && out.size() < 64 * 1024) {
                out.write(b, 0, n);
            }
            return out.toString(StandardCharsets.UTF_8.name());
        }
    }

    /** 读满 want 个字节，除非读到头了 */
    private static int readFully(InputStream in, byte[] buffer, int want) throws IOException {
        int total = 0;
        while (total < want) {
            int n = in.read(buffer, total, want - total);
            if (n < 0) {
                break;
            }
            total += n;
        }
        return total;
    }

    private static void close(InputStream in) {
        if (in != null) {
            try {
                in.close();
            } catch (IOException e) {
                // 不要紧
            }
        }
    }
}
