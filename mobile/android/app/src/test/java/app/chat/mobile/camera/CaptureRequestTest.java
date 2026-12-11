package app.chat.mobile.camera;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import app.chat.mobile.camera.CaptureRequest.Gallery;
import app.chat.mobile.camera.CaptureRequest.Kind;
import java.util.TimeZone;
import org.junit.Test;

/** 网页的选择框什么时候由外壳开系统相机、照片选择器，存进相册叫什么名字 */
public class CaptureRequestTest {

    private static final int Q = 29;

    @Test
    public void photoAndVideoWithCaptureUseTheSystemCamera() {
        assertEquals(Kind.PHOTO, CaptureRequest.decide(new String[] { "image/*" }, true, Q));
        assertEquals(Kind.VIDEO, CaptureRequest.decide(new String[] { "video/*" }, true, 35));
        assertEquals(Kind.PHOTO, CaptureRequest.decide(new String[] { " IMAGE/* ", "" }, true, Q));
    }

    @Test
    public void withoutCaptureItIsAnOrdinaryFilePicker() {
        assertEquals(Kind.DEFAULT, CaptureRequest.decide(new String[] { "image/*" }, false, Q));
        assertEquals(Kind.DEFAULT, CaptureRequest.decide(new String[] { "" }, false, Q));
    }

    @Test
    public void mixedOrOtherTypesGoToCapacitor() {
        assertEquals(Kind.DEFAULT, CaptureRequest.decide(new String[] { "image/*", "video/*" }, true, Q));
        assertEquals(Kind.DEFAULT, CaptureRequest.decide(new String[] { "image/*,video/*" }, true, Q));
        assertEquals(Kind.DEFAULT, CaptureRequest.decide(new String[] { "image/png" }, true, Q));
        assertEquals(Kind.DEFAULT, CaptureRequest.decide(new String[] {}, true, Q));
        assertEquals(Kind.DEFAULT, CaptureRequest.decide(null, true, Q));
    }

    @Test
    public void beforeAndroid10ItIsLeftToCapacitor() {
        assertEquals(Kind.DEFAULT, CaptureRequest.decide(new String[] { "image/*" }, true, 28));
    }

    @Test
    public void filesAreNamedLikeTheCameraDoes() {
        TimeZone kl = TimeZone.getTimeZone("Asia/Kuala_Lumpur");
        // 2026-12-09 02:15:00 UTC = 10:15 吉隆坡
        long t = 1_796_782_500_000L;
        assertEquals("IMG_20261209_101500.jpg", CaptureRequest.fileName(Kind.PHOTO, t, kl));
        assertEquals("VID_20261209_101500.mp4", CaptureRequest.fileName(Kind.VIDEO, t, kl));
        assertEquals("image/jpeg", CaptureRequest.mimeType(Kind.PHOTO));
        assertEquals("video/mp4", CaptureRequest.mimeType(Kind.VIDEO));
        assertEquals("DCIM/Chat", CaptureRequest.RELATIVE_PATH);
    }

    @Test
    public void onlyNonEmptyFilesAreSentAndEmptyEntriesAreDeleted() {
        assertTrue(CaptureRequest.send(true, 1));
        assertFalse(CaptureRequest.send(true, 0));
        assertFalse(CaptureRequest.send(false, 5000));
        assertTrue(CaptureRequest.discard(0));
        // 取消了但相机已经写了内容：不发，也不删
        assertFalse(CaptureRequest.discard(5000));
    }

    @Test
    public void pickingPhotosAndVideosOpensThePhotoPicker() {
        // 「从相册选」：accept="image/*,video/*"，不带 capture
        assertEquals(Gallery.IMAGES_AND_VIDEOS, CaptureRequest.gallery(new String[] { "image/*,video/*" }, false));
        assertEquals(Gallery.IMAGES_AND_VIDEOS, CaptureRequest.gallery(new String[] { "image/*", " VIDEO/* " }, false));
        assertEquals(Gallery.IMAGES, CaptureRequest.gallery(new String[] { "image/*", "" }, false));
        assertEquals(Gallery.VIDEOS, CaptureRequest.gallery(new String[] { "video/*" }, false));
    }

    @Test
    public void filesAndCameraDoNotOpenThePhotoPicker() {
        // 曲别针（什么都没写）、有别的类型（头像只收 png / jpeg 这些）、拍照录像：都不是
        assertEquals(Gallery.NONE, CaptureRequest.gallery(new String[] { "" }, false));
        assertEquals(Gallery.NONE, CaptureRequest.gallery(new String[] {}, false));
        assertEquals(Gallery.NONE, CaptureRequest.gallery(new String[] { "image/png,image/jpeg" }, false));
        assertEquals(Gallery.NONE, CaptureRequest.gallery(new String[] { "image/*,application/pdf" }, false));
        assertEquals(Gallery.NONE, CaptureRequest.gallery(new String[] { "image/*" }, true));
        assertEquals(Gallery.NONE, CaptureRequest.gallery(null, false));
    }

    @Test
    public void videosStopBeforeTheUploadLimit() {
        assertTrue(CaptureRequest.VIDEO_SIZE_LIMIT < 2L * 1024 * 1024 * 1024);
        assertTrue(CaptureRequest.VIDEO_SIZE_LIMIT > 1024L * 1024 * 1024);
    }
}
