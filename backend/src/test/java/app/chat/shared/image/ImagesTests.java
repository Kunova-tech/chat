package app.chat.shared.image;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.awt.Color;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import javax.imageio.ImageIO;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.api.Test;

/** 手机照片的 EXIF 方向：左上角那个像素转正后应该到哪里 */
class ImagesTests {

    private static final int RED = Color.RED.getRGB();

    /** 4×2 的蓝色图，左上角一个红点 */
    private static BufferedImage marked() {
        var image = new BufferedImage(4, 2, BufferedImage.TYPE_INT_RGB);
        for (int x = 0; x < 4; x++) {
            for (int y = 0; y < 2; y++) {
                image.setRGB(x, y, Color.BLUE.getRGB());
            }
        }
        image.setRGB(0, 0, RED);
        return image;
    }

    @ParameterizedTest(name = "orientation {0}")
    @CsvSource({
        "1, 0, 0",   // 不用转
        "2, 3, 0",   // 左右翻
        "3, 3, 1",   // 转 180°
        "4, 0, 1",   // 上下翻
        "5, 0, 0",   // 沿主对角线翻：结果是 2×4
        "6, 1, 0",   // 顺时针 90°：左上角到右上角
        "7, 1, 3",   // 沿副对角线翻
        "8, 0, 3",   // 逆时针 90°：左上角到左下角
    })
    void theTopLeftPixelEndsUpWhereTheCameraMeantIt(int orientation, int x, int y) {
        var source = marked();
        boolean swap = Images.swapsSides(orientation);
        var out = new BufferedImage(swap ? 2 : 4, swap ? 4 : 2, BufferedImage.TYPE_INT_RGB);
        var g = out.createGraphics();
        g.transform(Images.orient(orientation, 4, 2));
        g.drawImage(source, 0, 0, null);
        g.dispose();
        assertThat(out.getRGB(x, y)).as("red pixel at %d,%d", x, y).isEqualTo(RED);
    }

    @Test
    void readsTheOrientationFromJpegExif() {
        // FFD8，APP1（Exif，大端 TIFF，一个条目：0x0112 = 6），然后 SOS
        byte[] jpeg = {
            (byte) 0xFF, (byte) 0xD8,
            (byte) 0xFF, (byte) 0xE1, 0, 34,
            'E', 'x', 'i', 'f', 0, 0,
            'M', 'M', 0, 42, 0, 0, 0, 8,
            0, 1,
            0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0,
            0, 0, 0, 0,
            (byte) 0xFF, (byte) 0xDA, 0, 2,
        };
        assertThat(Images.exifOrientation(jpeg, jpeg.length)).isEqualTo(6);
        assertThat(Images.exifOrientation(jpeg, 10)).isEqualTo(1);
        assertThat(Images.exifOrientation(new byte[] {(byte) 0xFF, (byte) 0xD8, (byte) 0xFF, (byte) 0xDA, 0, 2}, 6))
            .isEqualTo(1);
    }

    @Test
    void sniffsTypesFromTheFirstBytesOnly() {
        assertThat(Images.sniff(new byte[] {(byte) 0x89, 'P', 'N', 'G', 13, 10, 26, 10}, 8)).isEqualTo("image/png");
        assertThat(Images.sniff(new byte[] {(byte) 0xFF, (byte) 0xD8, (byte) 0xFF}, 3)).isEqualTo("image/jpeg");
        assertThat(Images.sniff(new byte[] {'G', 'I', 'F', '8', '9', 'a'}, 6)).isEqualTo("image/gif");
        assertThat(Images.sniff("RIFF0000WEBP".getBytes(), 12)).isEqualTo("image/webp");
        assertThat(Images.sniff("<html>".getBytes(), 6)).isNull();
    }

    @Test
    void thumbnailsAreTurnedUpright() throws Exception {
        // 40×20 的横图，左上角 10×10 红块；方向 6（顺时针 90°）转正后是 20×40，红块在右上角
        var image = new BufferedImage(40, 20, BufferedImage.TYPE_INT_RGB);
        var g = image.createGraphics();
        g.setColor(Color.BLUE);
        g.fillRect(0, 0, 40, 20);
        g.setColor(Color.RED);
        g.fillRect(0, 0, 10, 10);
        g.dispose();
        var png = new ByteArrayOutputStream();
        ImageIO.write(image, "png", png);

        var thumbnail = Images.thumbnail(new ByteArrayInputStream(png.toByteArray()), new Images.Size(40, 20), 6);
        assertThat(thumbnail.mimeType()).isEqualTo("image/jpeg");
        var result = ImageIO.read(new ByteArrayInputStream(thumbnail.bytes()));
        assertThat(result.getWidth()).isEqualTo(20);
        assertThat(result.getHeight()).isEqualTo(40);
        var topRight = new Color(result.getRGB(15, 4));
        assertThat(topRight.getRed()).isGreaterThan(200);
        assertThat(topRight.getBlue()).isLessThan(80);
        var bottomLeft = new Color(result.getRGB(4, 35));
        assertThat(bottomLeft.getBlue()).isGreaterThan(200);
    }

    @Test
    void bigImagesShrinkToTheThumbnailSize() throws Exception {
        var image = new BufferedImage(3000, 1000, BufferedImage.TYPE_INT_ARGB);
        var png = new ByteArrayOutputStream();
        ImageIO.write(image, "png", png);
        var thumbnail = Images.thumbnail(new ByteArrayInputStream(png.toByteArray()), new Images.Size(3000, 1000), 1);
        assertThat(thumbnail.mimeType()).isEqualTo("image/png");
        var result = ImageIO.read(new ByteArrayInputStream(thumbnail.bytes()));
        assertThat(result.getWidth()).isEqualTo(Images.THUMB);
        assertThat(result.getHeight()).isEqualTo(160);
    }

    @Test
    void screenVersionsShrinkTheLongSideAndTurnUpright() throws Exception {
        // 3000×1500 的横图，左上角红块；方向 6 转正后是竖的，长边缩到 2000，红块在右上角
        var image = new BufferedImage(3000, 1500, BufferedImage.TYPE_INT_RGB);
        var g = image.createGraphics();
        g.setColor(Color.BLUE);
        g.fillRect(0, 0, 3000, 1500);
        g.setColor(Color.RED);
        g.fillRect(0, 0, 600, 600);
        g.dispose();
        var jpeg = encode(image, "jpeg");

        var view = Images.screenJpeg(new ByteArrayInputStream(jpeg), new Images.Size(3000, 1500), 6, 2000, 16_000_000L);
        assertThat(Images.sniff(view, view.length)).isEqualTo("image/jpeg");
        var result = ImageIO.read(new ByteArrayInputStream(view));
        assertThat(result.getWidth()).isEqualTo(1000);
        assertThat(result.getHeight()).isEqualTo(2000);
        var topRight = new Color(result.getRGB(900, 100));
        assertThat(topRight.getRed()).isGreaterThan(200);
        assertThat(topRight.getBlue()).isLessThan(80);

        // 像素超过上限时隔行隔列读，大小还是对的
        var stepped = ImageIO.read(new ByteArrayInputStream(
            Images.screenJpeg(new ByteArrayInputStream(jpeg), new Images.Size(3000, 1500), 1, 2000, 1_000_000L)));
        assertThat(stepped.getWidth()).isEqualTo(Math.min(2000, 3000 / 3));
    }

    @Test
    void screenVersionsDoNotGrowSmallImagesOrTouchTransparentOnes() throws Exception {
        var small = encode(new BufferedImage(800, 600, BufferedImage.TYPE_INT_RGB), "jpeg");
        var view = ImageIO.read(new ByteArrayInputStream(
            Images.screenJpeg(new ByteArrayInputStream(small), new Images.Size(800, 600), 1, 2560, 16_000_000L)));
        assertThat(view.getWidth()).isEqualTo(800);

        var transparent = encode(new BufferedImage(3000, 1000, BufferedImage.TYPE_INT_ARGB), "png");
        assertThat(Images.screenJpeg(new ByteArrayInputStream(transparent), new Images.Size(3000, 1000), 1, 2560,
            16_000_000L)).isNull();
    }

    private static byte[] encode(BufferedImage image, String format) throws Exception {
        var out = new ByteArrayOutputStream();
        ImageIO.write(image, format, out);
        return out.toByteArray();
    }

    @Test
    void squareJpegIsSquare() throws Exception {
        var png = encode(new BufferedImage(300, 200, BufferedImage.TYPE_INT_RGB), "png");
        var bytes = Images.squareJpeg(new ByteArrayInputStream(png), new Images.Size(300, 200), 1, 256);
        assertThat(Images.sniff(bytes, bytes.length)).isEqualTo("image/jpeg");
        var result = ImageIO.read(new ByteArrayInputStream(bytes));
        assertThat(result.getWidth()).isEqualTo(256);
        assertThat(result.getHeight()).isEqualTo(256);
    }

    @Test
    void squareJpegHonoursOrientation() throws Exception {
        // 左半红、右半蓝的横图；方向 6（顺时针 90°）转正后左边到上边：上半红、下半蓝
        var image = new BufferedImage(200, 100, BufferedImage.TYPE_INT_RGB);
        var g = image.createGraphics();
        g.setColor(Color.RED);
        g.fillRect(0, 0, 100, 100);
        g.setColor(Color.BLUE);
        g.fillRect(100, 0, 100, 100);
        g.dispose();
        var bytes = Images.squareJpeg(new ByteArrayInputStream(encode(image, "jpg")), new Images.Size(200, 100), 6, 64);
        var result = ImageIO.read(new ByteArrayInputStream(bytes));
        var top = new Color(result.getRGB(32, 8));
        var bottom = new Color(result.getRGB(32, 56));
        assertThat(top.getRed()).isGreaterThan(200);
        assertThat(top.getBlue()).isLessThan(80);
        assertThat(bottom.getBlue()).isGreaterThan(200);
        assertThat(bottom.getRed()).isLessThan(80);
    }

    @Test
    void squareJpegHasNoMetadata() throws Exception {
        var png = encode(new BufferedImage(120, 120, BufferedImage.TYPE_INT_RGB), "png");
        var bytes = Images.squareJpeg(new ByteArrayInputStream(png), new Images.Size(120, 120), 1, 64);
        assertThat(new String(bytes, java.nio.charset.StandardCharsets.ISO_8859_1)).doesNotContain("Exif");
    }

    @Test
    void hugePixelCountIsRejected() {
        var empty = new ByteArrayInputStream(new byte[0]);
        assertThatThrownBy(() -> Images.squareJpeg(empty, new Images.Size(20000, 20000), 1, 256))
            .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void extremelyLongSideIsRejectedBeforeDecoding() {
        // 2000 万 × 2：总像素没超，可解码时每行缓冲按整行宽度分配，会占几百 MB
        var empty = new ByteArrayInputStream(new byte[0]);
        assertThatThrownBy(() -> Images.squareJpeg(empty, new Images.Size(20_000_000, 2), 1, 256))
            .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> Images.squareJpeg(empty, new Images.Size(2, 20_001), 1, 256))
            .isInstanceOf(IllegalArgumentException.class);
        assertThat(Images.tooBigToDecode(new Images.Size(Images.MAX_SIDE, 2500))).isFalse();
        assertThat(Images.tooBigToDecode(null)).isTrue();
    }
}
