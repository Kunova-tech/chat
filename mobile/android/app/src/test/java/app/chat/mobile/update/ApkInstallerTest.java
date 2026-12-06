package app.chat.mobile.update;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.atomic.AtomicBoolean;
import org.junit.Test;

public class ApkInstallerTest {

    @Test
    public void 边拷边算出_sha256() throws IOException {
        byte[] data = "abc".getBytes(StandardCharsets.US_ASCII);
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        String hash = ApkInstaller.copyAndHash(new ByteArrayInputStream(data), out, data.length, p -> {}, new AtomicBoolean());
        assertEquals("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", hash);
        assertArrayEquals(data, out.toByteArray());
    }

    @Test
    public void 报进度_不知道大小时不报() throws IOException {
        byte[] data = new byte[200_000];
        List<Integer> seen = new ArrayList<>();
        ApkInstaller.copyAndHash(new ByteArrayInputStream(data), new ByteArrayOutputStream(), data.length, seen::add, new AtomicBoolean());
        assertEquals(Integer.valueOf(100), seen.get(seen.size() - 1));
        for (int i = 1; i < seen.size(); i++) {
            assertTrue("进度只往前走", seen.get(i) > seen.get(i - 1));
        }
        List<Integer> unknown = new ArrayList<>();
        ApkInstaller.copyAndHash(new ByteArrayInputStream(data), new ByteArrayOutputStream(), -1, unknown::add, new AtomicBoolean());
        assertTrue(unknown.isEmpty());
    }

    @Test(expected = IOException.class)
    public void 取消了就停() throws IOException {
        ApkInstaller.copyAndHash(new ByteArrayInputStream(new byte[100]), new ByteArrayOutputStream(), 100, p -> {}, new AtomicBoolean(true));
    }
}
