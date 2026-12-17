package app.chat.shared.image;

import java.awt.Graphics2D;
import java.awt.RenderingHints;
import java.awt.geom.AffineTransform;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.Iterator;
import javax.imageio.IIOImage;
import javax.imageio.ImageIO;
import javax.imageio.ImageReadParam;
import javax.imageio.ImageReader;
import javax.imageio.ImageWriteParam;
import javax.imageio.ImageWriter;
import javax.imageio.stream.ImageInputStream;
import javax.imageio.stream.MemoryCacheImageOutputStream;

/**
 * 图片的类型、尺寸和缩略图。类型只看文件开头的字节，不信浏览器给的 Content-Type 和扩展名：
 * 这样「改了扩展名的网页」不会被当成图片在页面里打开。
 */
public final class Images {

    /** 缩略图最长边 */
    public static final int THUMB = 480;
    /** 像素超过这个数不做缩略图（防止「解压炸弹」占满内存），前端直接显示原图或文件卡片 */
    public static final long MAX_PIXELS = 50_000_000L;
    /**
     * 某一边超过这个数也不解码：特别扁长的 PNG（比如 2000 万 × 2）总像素不多、文件只有几百 KB，
     * 可解码时每一行的缓冲按整行宽度分配，一张就能占几百 MB 内存。手机全景照片也到不了这么长。
     */
    public static final int MAX_SIDE = 20_000;

    private Images() {
    }

    /** 尺寸未知、像素超过 {@link #MAX_PIXELS}、或者某一边超过 {@link #MAX_SIDE}：这种图不解码 */
    public static boolean tooBigToDecode(Size size) {
        return size == null || size.width() > MAX_SIDE || size.height() > MAX_SIDE
            || (long) size.width() * size.height() > MAX_PIXELS;
    }

    /** 文件开头的字节说明它是哪种图片；不是我们显示的图片类型时返回 null */
    public static String sniff(byte[] head, int length) {
        if (length >= 8 && (head[0] & 0xFF) == 0x89 && head[1] == 'P' && head[2] == 'N' && head[3] == 'G') {
            return "image/png";
        }
        if (length >= 3 && (head[0] & 0xFF) == 0xFF && (head[1] & 0xFF) == 0xD8 && (head[2] & 0xFF) == 0xFF) {
            return "image/jpeg";
        }
        if (length >= 6 && head[0] == 'G' && head[1] == 'I' && head[2] == 'F' && head[3] == '8') {
            return "image/gif";
        }
        if (length >= 12 && head[0] == 'R' && head[1] == 'I' && head[2] == 'F' && head[3] == 'F'
            && head[8] == 'W' && head[9] == 'E' && head[10] == 'B' && head[11] == 'P') {
            return "image/webp";
        }
        return null;
    }

    public record Size(int width, int height) {
    }

    /** 只读文件头拿到尺寸，不解码整张图。Java 自带的 ImageIO 不认识 webp，这时返回 null */
    public static Size size(InputStream in) throws IOException {
        try (ImageInputStream stream = ImageIO.createImageInputStream(in)) {
            if (stream == null) {
                return null;
            }
            Iterator<ImageReader> readers = ImageIO.getImageReaders(stream);
            if (!readers.hasNext()) {
                return null;
            }
            ImageReader reader = readers.next();
            try {
                reader.setInput(stream, true, true);
                return new Size(reader.getWidth(0), reader.getHeight(0));
            } finally {
                reader.dispose();
            }
        }
    }

    /**
     * JPEG 的 EXIF 方向（1–8），没有时是 1。手机拍的照片常常是横着存、靠这个标记告诉看图软件转过来；
     * 浏览器显示原图时会转，Java 不会，所以做缩略图时要自己转。
     */
    public static int exifOrientation(byte[] data, int length) {
        try {
            int i = 2;
            while (i + 4 <= length && (data[i] & 0xFF) == 0xFF) {
                int marker = data[i + 1] & 0xFF;
                int size = ((data[i + 2] & 0xFF) << 8) | (data[i + 3] & 0xFF);
                if (marker == 0xDA || size < 2) {
                    return 1;
                }
                if (marker == 0xE1 && i + 10 <= length && data[i + 4] == 'E' && data[i + 5] == 'x'
                    && data[i + 6] == 'i' && data[i + 7] == 'f') {
                    return orientationFromTiff(data, i + 10, Math.min(length, i + 2 + size));
                }
                i += 2 + size;
            }
        } catch (ArrayIndexOutOfBoundsException e) {
            // 文件头坏了就当没有方向标记
        }
        return 1;
    }

    private static int orientationFromTiff(byte[] d, int start, int end) {
        boolean little = d[start] == 'I' && d[start + 1] == 'I';
        int ifd = start + readInt(d, start + 4, little);
        if (ifd + 2 > end) {
            return 1;
        }
        int entries = readShort(d, ifd, little);
        for (int n = 0; n < entries; n++) {
            int entry = ifd + 2 + n * 12;
            if (entry + 12 > end) {
                return 1;
            }
            if (readShort(d, entry, little) == 0x0112) {
                int value = readShort(d, entry + 8, little);
                return value >= 1 && value <= 8 ? value : 1;
            }
        }
        return 1;
    }

    private static int readShort(byte[] d, int at, boolean little) {
        return little ? (d[at] & 0xFF) | ((d[at + 1] & 0xFF) << 8) : ((d[at] & 0xFF) << 8) | (d[at + 1] & 0xFF);
    }

    private static int readInt(byte[] d, int at, boolean little) {
        return little
            ? (d[at] & 0xFF) | ((d[at + 1] & 0xFF) << 8) | ((d[at + 2] & 0xFF) << 16) | ((d[at + 3] & 0xFF) << 24)
            : ((d[at] & 0xFF) << 24) | ((d[at + 1] & 0xFF) << 16) | ((d[at + 2] & 0xFF) << 8) | (d[at + 3] & 0xFF);
    }

    /** 方向 5–8 是转了 90 度，显示时宽高要对调 */
    public static boolean swapsSides(int orientation) {
        return orientation >= 5;
    }

    public record Thumbnail(byte[] bytes, String mimeType) {
    }

    /**
     * 缩到最长边 {@link #THUMB}，按 EXIF 方向转正。有透明通道存 PNG，否则存 JPEG。
     * 大图先隔行隔列读（subsampling），不把几千万像素整张读进内存。
     */
    public static Thumbnail thumbnail(InputStream in, Size size, int orientation) throws IOException {
        return thumbnail(in, size, orientation, THUMB);
    }

    /** 同上，最长边缩到 maxSide（链接预览的大图要清楚一点） */
    public static Thumbnail thumbnail(InputStream in, Size size, int orientation, int maxSide) throws IOException {
        BufferedImage source = readDownsampled(in, size, maxSide * 2);
        if (source == null) {
            return null;
        }
        boolean alpha = source.getColorModel().hasAlpha();
        double scale = Math.min(1.0, (double) maxSide / Math.max(source.getWidth(), source.getHeight()));
        int w = Math.max(1, (int) Math.round(source.getWidth() * scale));
        int h = Math.max(1, (int) Math.round(source.getHeight() * scale));
        boolean swap = swapsSides(orientation);
        var out = new BufferedImage(swap ? h : w, swap ? w : h, alpha ? BufferedImage.TYPE_INT_ARGB : BufferedImage.TYPE_INT_RGB);
        Graphics2D g = out.createGraphics();
        try {
            g.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BICUBIC);
            g.setRenderingHint(RenderingHints.KEY_RENDERING, RenderingHints.VALUE_RENDER_QUALITY);
            g.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON);
            g.transform(orient(orientation, w, h));
            g.drawImage(source, 0, 0, w, h, null);
        } finally {
            g.dispose();
        }
        var bytes = new ByteArrayOutputStream();
        if (alpha) {
            ImageIO.write(out, "png", bytes);
            return new Thumbnail(bytes.toByteArray(), "image/png");
        }
        return new Thumbnail(jpeg(out), "image/jpeg");
    }

    /**
     * 转正方向后取中间的正方形，缩成 side×side 的 JPEG（质量 0.85，不带任何元数据）。
     * 尺寸未知、像素太多或某一边太长（{@link #tooBigToDecode}）时抛 IllegalArgumentException；读不出图片时抛 IOException。
     */
    public static byte[] squareJpeg(InputStream in, Size size, int orientation, int side) throws IOException {
        if (tooBigToDecode(size)) {
            throw new IllegalArgumentException("image size unknown or too large");
        }
        BufferedImage source = readDownsampled(in, size, side * 2);
        if (source == null) {
            throw new IOException("not a readable image");
        }
        // 先按原尺寸转正（读进来的已经是隔行隔列缩小过的，不大）
        int sw = source.getWidth();
        int sh = source.getHeight();
        boolean swap = swapsSides(orientation);
        int uw = swap ? sh : sw;
        int uh = swap ? sw : sh;
        var upright = new BufferedImage(uw, uh, BufferedImage.TYPE_INT_RGB);
        Graphics2D g = upright.createGraphics();
        try {
            g.setColor(java.awt.Color.WHITE);
            g.fillRect(0, 0, uw, uh);
            g.transform(orient(orientation, sw, sh));
            g.drawImage(source, 0, 0, null);
        } finally {
            g.dispose();
        }
        // 取中间的正方形，缩到 side×side
        int edge = Math.min(uw, uh);
        var square = upright.getSubimage((uw - edge) / 2, (uh - edge) / 2, edge, edge);
        var out = new BufferedImage(side, side, BufferedImage.TYPE_INT_RGB);
        g = out.createGraphics();
        try {
            g.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BICUBIC);
            g.setRenderingHint(RenderingHints.KEY_RENDERING, RenderingHints.VALUE_RENDER_QUALITY);
            g.drawImage(square, 0, 0, side, side, null);
        } finally {
            g.dispose();
        }
        return jpeg(out);
    }

    /**
     * 贴纸：缩到最长边不超过 maxSide（小图不放大），保留透明，存成不带元数据的 PNG。
     * 尺寸未知或太大（{@link #tooBigToDecode}）时抛 IllegalArgumentException；读不出图片时抛 IOException。
     */
    public static Sticker stickerPng(InputStream in, Size size, int maxSide) throws IOException {
        if (tooBigToDecode(size)) {
            throw new IllegalArgumentException("image size unknown or too large");
        }
        BufferedImage source = readDownsampled(in, size, maxSide * 2);
        if (source == null) {
            throw new IOException("not a readable image");
        }
        double scale = Math.min(1.0, (double) maxSide / Math.max(source.getWidth(), source.getHeight()));
        int w = Math.max(1, (int) Math.round(source.getWidth() * scale));
        int h = Math.max(1, (int) Math.round(source.getHeight() * scale));
        var out = new BufferedImage(w, h, BufferedImage.TYPE_INT_ARGB);
        Graphics2D g = out.createGraphics();
        try {
            g.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BICUBIC);
            g.setRenderingHint(RenderingHints.KEY_RENDERING, RenderingHints.VALUE_RENDER_QUALITY);
            g.drawImage(source, 0, 0, w, h, null);
        } finally {
            g.dispose();
        }
        var bytes = new ByteArrayOutputStream();
        ImageIO.write(out, "png", bytes);
        return new Sticker(bytes.toByteArray(), w, h);
    }

    public record Sticker(byte[] png, int width, int height) {
    }

    /**
     * 屏幕版：在聊天里点开看的那份（原图留着下载、放大细看）。按 EXIF 方向转正，最长边缩到 maxSide（小的不放大），
     * 存成不带元数据的 JPEG。为了文字清楚，尽量整张解码再一步步缩（隔行隔列读会让字发虚、出锯齿），
     * 只有像素超过 maxDecodePixels 时才隔行隔列读，免得一张图占太多内存。
     * 有透明通道的（PNG 贴图、标志）不做，返回 null；读不出来也返回 null。
     */
    public static byte[] screenJpeg(InputStream in, Size size, int orientation, int maxSide, long maxDecodePixels)
        throws IOException {
        if (tooBigToDecode(size)) {
            return null;
        }
        int step = 1;
        while ((long) (size.width() / step) * (size.height() / step) > maxDecodePixels) {
            step++;
        }
        BufferedImage source = readWithStep(in, step);
        if (source == null || source.getColorModel().hasAlpha()) {
            return null;
        }
        double scale = Math.min(1.0, (double) maxSide / Math.max(source.getWidth(), source.getHeight()));
        int w = Math.max(1, (int) Math.round(source.getWidth() * scale));
        int h = Math.max(1, (int) Math.round(source.getHeight() * scale));
        // 一次缩太多 Java 的插值会漏掉像素（字发虚），先对半缩到目标的两倍以内，最后一步再缩到位
        BufferedImage current = source;
        while (current.getWidth() >= w * 2 && current.getHeight() >= h * 2) {
            current = draw(current, current.getWidth() / 2, current.getHeight() / 2, RenderingHints.VALUE_INTERPOLATION_BILINEAR);
        }
        boolean swap = swapsSides(orientation);
        var out = new BufferedImage(swap ? h : w, swap ? w : h, BufferedImage.TYPE_INT_RGB);
        Graphics2D g = out.createGraphics();
        try {
            g.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BICUBIC);
            g.setRenderingHint(RenderingHints.KEY_RENDERING, RenderingHints.VALUE_RENDER_QUALITY);
            g.transform(orient(orientation, w, h));
            g.drawImage(current, 0, 0, w, h, null);
        } finally {
            g.dispose();
        }
        return jpeg(out);
    }

    /** 把图画成 w×h（不转方向） */
    private static BufferedImage draw(BufferedImage source, int w, int h, Object interpolation) {
        var out = new BufferedImage(w, h, BufferedImage.TYPE_INT_RGB);
        Graphics2D g = out.createGraphics();
        try {
            g.setRenderingHint(RenderingHints.KEY_INTERPOLATION, interpolation);
            g.setRenderingHint(RenderingHints.KEY_RENDERING, RenderingHints.VALUE_RENDER_QUALITY);
            g.drawImage(source, 0, 0, w, h, null);
        } finally {
            g.dispose();
        }
        return out;
    }

    /** 大图先隔行隔列读（最长边不超过 target 的两倍左右），不把几千万像素整张读进内存；不是图片时返回 null */
    private static BufferedImage readDownsampled(InputStream in, Size size, int target) throws IOException {
        return readWithStep(in, Math.max(1, Math.max(size.width(), size.height()) / target));
    }

    /** 每隔 step 行、step 列读一个像素（1 是整张读）；不是图片时返回 null */
    private static BufferedImage readWithStep(InputStream in, int step) throws IOException {
        try (ImageInputStream stream = ImageIO.createImageInputStream(in)) {
            Iterator<ImageReader> readers = ImageIO.getImageReaders(stream);
            if (!readers.hasNext()) {
                return null;
            }
            ImageReader reader = readers.next();
            try {
                reader.setInput(stream, true, true);
                ImageReadParam param = reader.getDefaultReadParam();
                param.setSourceSubsampling(step, step, 0, 0);
                return reader.read(0, param);
            } finally {
                reader.dispose();
            }
        }
    }

    /** 存成 JPEG，质量 0.85，元数据传 null（不写 EXIF 等） */
    private static byte[] jpeg(BufferedImage image) throws IOException {
        var bytes = new ByteArrayOutputStream();
        ImageWriter writer = ImageIO.getImageWritersByFormatName("jpeg").next();
        try (var output = new MemoryCacheImageOutputStream(bytes)) {
            writer.setOutput(output);
            ImageWriteParam param = writer.getDefaultWriteParam();
            param.setCompressionMode(ImageWriteParam.MODE_EXPLICIT);
            param.setCompressionQuality(0.85f);
            writer.write(null, new IIOImage(image, null, null), param);
        } finally {
            writer.dispose();
        }
        return bytes.toByteArray();
    }

    /**
     * 把 w×h 的原图按 EXIF 方向画到目标图上的变换。写成 x' = m00·x + m01·y + m02、y' = m10·x + m11·y + m12：
     * 2 左右翻，3 转 180°，4 上下翻，5 沿主对角线翻，6 顺时针 90°，7 沿副对角线翻，8 逆时针 90°。
     */
    public static AffineTransform orient(int orientation, int w, int h) {
        return switch (orientation) {
            case 2 -> new AffineTransform(-1, 0, 0, 1, w, 0);
            case 3 -> new AffineTransform(-1, 0, 0, -1, w, h);
            case 4 -> new AffineTransform(1, 0, 0, -1, 0, h);
            case 5 -> new AffineTransform(0, 1, 1, 0, 0, 0);
            case 6 -> new AffineTransform(0, 1, -1, 0, h, 0);
            case 7 -> new AffineTransform(0, -1, -1, 0, h, w);
            case 8 -> new AffineTransform(0, -1, 1, 0, 0, w);
            default -> new AffineTransform();
        };
    }
}
