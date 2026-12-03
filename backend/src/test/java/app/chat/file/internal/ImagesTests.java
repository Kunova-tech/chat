package app.chat.file.internal;

import static org.assertj.core.api.Assertions.assertThat;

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
}
