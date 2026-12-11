package app.chat.mobile.upload;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Random;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;

/** 外壳分片上传对着一个假的后端（本机的 HTTP 服务）跑：按顺序传完、断了接着传、带登录 Cookie、能停 */
public class ShellUploadTest {

    private static final String ID = "0b6f3f5e-8f0a-4c1e-9d55-2f3c1a7b9e10";
    private static final int MB = 1024 * 1024;

    private ServerSocket server;
    private Thread loop;
    private String base;
    /** 后端收到的内容 */
    private final ByteArrayOutputStream stored = new ByteArrayOutputStream();
    private final List<Long> offsets = Collections.synchronizedList(new ArrayList<>());
    private final List<String> cookies = Collections.synchronizedList(new ArrayList<>());
    private final List<String> tokens = Collections.synchronizedList(new ArrayList<>());
    /** 第几个 PUT 收下内容但不回应（回应丢了）；-1 是不丢 */
    private volatile int dropReplyOf = -1;
    /** 第几个 PUT 回 404 */
    private volatile int notFoundOn = -1;
    private int puts = 0;

    /** 一个很小的 HTTP 服务：一个连接一个请求，回完就关（安卓的测试环境里没有 com.sun.net.httpserver） */
    @Before
    public void start() throws IOException {
        server = new ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"));
        base = "http://127.0.0.1:" + server.getLocalPort();
        loop = new Thread(() -> {
            while (!server.isClosed()) {
                try (Socket socket = server.accept()) {
                    handle(socket);
                } catch (IOException e) {
                    // 关掉了或者对方断了
                }
            }
        });
        loop.start();
    }

    @After
    public void stop() throws Exception {
        server.close();
        loop.join(2000);
    }

    private synchronized void handle(Socket socket) throws IOException {
        InputStream in = socket.getInputStream();
        String requestLine = line(in);
        if (requestLine == null) {
            return;
        }
        String[] parts = requestLine.split(" ");
        String method = parts[0];
        String target = parts[1];
        long length = 0;
        String cookie = null;
        String token = null;
        for (String header = line(in); header != null && !header.isEmpty(); header = line(in)) {
            int colon = header.indexOf(':');
            String name = header.substring(0, colon).trim().toLowerCase(java.util.Locale.ROOT);
            String value = header.substring(colon + 1).trim();
            if (name.equals("content-length")) length = Long.parseLong(value);
            if (name.equals("cookie")) cookie = value;
            if (name.equals("x-xsrf-token")) token = value;
        }
        byte[] body = in.readNBytes((int) length);
        cookies.add(cookie);
        tokens.add(token);
        OutputStream out = socket.getOutputStream();
        if (!target.startsWith("/api/uploads/" + ID)) {
            reply(out, 404, "{\"code\":\"not_found\"}");
            return;
        }
        if ("GET".equals(method)) {
            reply(out, 200, "{\"id\":\"" + ID + "\",\"received\":" + stored.size() + "}");
            return;
        }
        int index = puts++;
        long offset = Long.parseLong(target.substring(target.indexOf("offset=") + 7));
        offsets.add(offset);
        if (index == notFoundOn) {
            reply(out, 404, "{\"code\":\"upload_not_found\"}");
            return;
        }
        if (offset != stored.size()) {
            reply(out, 409, "{\"code\":\"upload_offset\"}");
            return;
        }
        stored.write(body);
        if (index == dropReplyOf) {
            // 收下了，但回应没到手机（网断了）：不回就关
            return;
        }
        reply(out, 200, "{\"id\":\"" + ID + "\",\"received\":" + stored.size() + "}");
    }

    private static String line(InputStream in) throws IOException {
        StringBuilder s = new StringBuilder();
        int c;
        while ((c = in.read()) != -1) {
            if (c == '\n') {
                return s.toString().replace("\r", "");
            }
            s.append((char) c);
        }
        return s.length() == 0 ? null : s.toString();
    }

    private static void reply(OutputStream out, int status, String json) throws IOException {
        byte[] bytes = json.getBytes(StandardCharsets.UTF_8);
        String head = "HTTP/1.1 " + status + " X\r\nContent-Type: application/json\r\nContent-Length: " + bytes.length
            + "\r\nConnection: close\r\n\r\n";
        out.write(head.getBytes(StandardCharsets.US_ASCII));
        out.write(bytes);
        out.flush();
    }

    private static byte[] content(int size) {
        byte[] bytes = new byte[size];
        new Random(7).nextBytes(bytes);
        return bytes;
    }

    private static ShellUpload.Source from(byte[] content) {
        return offset -> {
            InputStream in = new ByteArrayInputStream(content);
            in.skip(offset);
            return in;
        };
    }

    private static final ShellUpload.Auth AUTH = new ShellUpload.Auth() {
        @Override
        public String cookies() {
            return "SESSION=s1; XSRF-TOKEN=t1";
        }

        @Override
        public String csrfToken() {
            return "t1";
        }
    };

    @Test
    public void sendsEverythingInGrowingPartsWithTheLogin() throws Exception {
        byte[] content = content(30 * MB + 5);
        List<Long> progress = new ArrayList<>();
        long received = ShellUpload.run(base, ID, content.length, from(content), AUTH, progress::add, ms -> { });
        assertEquals(content.length, received);
        assertArrayEquals(content, stored.toByteArray());
        assertEquals(List.of(0L, 4L * MB, 12L * MB, 28L * MB), offsets);
        assertEquals(Long.valueOf(content.length), progress.get(progress.size() - 1));
        assertTrue(cookies.stream().allMatch("SESSION=s1; XSRF-TOKEN=t1"::equals));
        assertTrue(tokens.stream().allMatch("t1"::equals));
    }

    @Test
    public void whenTheReplyIsLostItAsksAndGoesOnFromThere() throws Exception {
        dropReplyOf = 1;
        byte[] content = content(20 * MB);
        List<Long> waits = new ArrayList<>();
        long received = ShellUpload.run(base, ID, content.length, from(content), AUTH, bytes -> { }, waits::add);
        assertEquals(content.length, received);
        assertArrayEquals(content, stored.toByteArray());
        assertEquals(1, waits.size());
        // 第二块（4–12 MB）其实收到了：问过以后从 12 MB 接着传，不重传
        assertEquals(List.of(0L, 4L * MB, 12L * MB), offsets.subList(0, 3));
    }

    @Test
    public void anUploadThatIsGoneStops() {
        notFoundOn = 0;
        try {
            ShellUpload.run(base, ID, 10, from(content(10)), AUTH, bytes -> { }, ms -> { });
            fail();
        } catch (ShellUpload.Failure e) {
            assertEquals("upload_not_found", e.code);
        }
    }

    @Test
    public void cancellingStopsBetweenParts() {
        byte[] content = content(12 * MB);
        try {
            ShellUpload.run(base, ID, content.length, from(content), AUTH, bytes -> ShellUpload.cancel(ID), ms -> { });
            fail();
        } catch (ShellUpload.Failure e) {
            assertEquals("aborted", e.code);
        }
        assertEquals(1, offsets.size());
    }

    @Test
    public void refusesAnIdThatIsNotAnUpload() {
        try {
            ShellUpload.run(base, "../calls/x/decline", 10, from(content(10)), AUTH, bytes -> { }, ms -> { });
            fail();
        } catch (ShellUpload.Failure e) {
            assertEquals("bad_upload", e.code);
        }
        assertEquals(0, offsets.size());
    }
}
