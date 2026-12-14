package app.chat.shared.image;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;

/**
 * GIF 动图：不重新编码（Java 自带的 ImageIO 只能好好读第一帧，写回去动画就没了），
 * 而是按 GIF 的块结构走一遍，原样留下画面和每帧的时间、循环设置，丢掉注释和别的程序写进去的扩展块（元数据），
 * 结尾标记后面多出来的字节也不要（防止 GIF 后面拼一段别的文件）。
 */
public final class Gifs {

    private Gifs() {
    }

    /** 整理好的动图：bytes 是去掉元数据的 GIF，frames 是帧数 */
    public record Cleaned(byte[] bytes, int width, int height, int frames) {
    }

    /** 整理一张 GIF。结构不对、读到一半没了时抛 IOException */
    public static Cleaned clean(byte[] in) throws IOException {
        var r = new Reader(in);
        var out = new ByteArrayOutputStream(in.length);
        byte[] header = r.take(6);
        if (header[0] != 'G' || header[1] != 'I' || header[2] != 'F' || header[3] != '8') {
            throw new IOException("not a gif");
        }
        out.write(header);
        byte[] screen = r.take(7);
        out.write(screen);
        int width = (screen[0] & 0xFF) | (screen[1] & 0xFF) << 8;
        int height = (screen[2] & 0xFF) | (screen[3] & 0xFF) << 8;
        if ((screen[4] & 0x80) != 0) {
            out.write(r.take(3 << ((screen[4] & 7) + 1)));
        }
        int frames = 0;
        while (true) {
            int block = r.next();
            if (block == 0x3B) {
                out.write(0x3B);
                break;
            }
            if (block == 0x2C) {
                byte[] descriptor = r.take(9);
                out.write(0x2C);
                out.write(descriptor);
                if ((descriptor[8] & 0x80) != 0) {
                    out.write(r.take(3 << ((descriptor[8] & 7) + 1)));
                }
                out.write(r.next()); // LZW 最小码长
                out.write(r.subBlocks());
                frames++;
            } else if (block == 0x21) {
                int label = r.next();
                byte[] body = r.subBlocks();
                if (keep(label, body)) {
                    out.write(0x21);
                    out.write(label);
                    out.write(body);
                }
            } else {
                throw new IOException("bad gif block");
            }
        }
        if (width == 0 || height == 0 || frames == 0) {
            throw new IOException("empty gif");
        }
        return new Cleaned(out.toByteArray(), width, height, frames);
    }

    /** 留下：每帧的时间和透明（0xF9）、循环次数（NETSCAPE2.0 / ANIMEXTS1.0）；注释（0xFE）、别的程序的扩展块、纯文字块都丢掉 */
    private static boolean keep(int label, byte[] body) {
        if (label == 0xF9) {
            return true;
        }
        if (label == 0xFF && body.length >= 12 && body[0] == 11) {
            var app = new String(body, 1, 11, StandardCharsets.US_ASCII);
            return app.equals("NETSCAPE2.0") || app.equals("ANIMEXTS1.0");
        }
        return false;
    }

    private static final class Reader {
        private final byte[] data;
        private int at;

        Reader(byte[] data) {
            this.data = data;
        }

        int next() throws IOException {
            if (at >= data.length) {
                throw new IOException("gif cut short");
            }
            return data[at++] & 0xFF;
        }

        byte[] take(int n) throws IOException {
            if (n > data.length - at) {
                throw new IOException("gif cut short");
            }
            byte[] part = new byte[n];
            System.arraycopy(data, at, part, 0, n);
            at += n;
            return part;
        }

        /** 一串子块（每块开头一个字节是长度），连同最后的 0 一起原样返回 */
        byte[] subBlocks() throws IOException {
            int start = at;
            while (true) {
                int length = next();
                if (length == 0) {
                    break;
                }
                take(length);
            }
            byte[] part = new byte[at - start];
            System.arraycopy(data, start, part, 0, part.length);
            return part;
        }
    }
}
