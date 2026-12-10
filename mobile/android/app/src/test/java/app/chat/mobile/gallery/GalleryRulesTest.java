package app.chat.mobile.gallery;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/** 相册面板：权限算成哪一档、id 认不认、一页和一段的大小 */
public class GalleryRulesTest {

    @Test
    public void android13AndLaterLookAtMediaPermissions() {
        assertEquals(GalleryRules.FULL, GalleryRules.access(33, true, true, false, false));
        assertEquals(GalleryRules.FULL, GalleryRules.access(35, true, false, false, false));
        assertEquals(GalleryRules.DENIED, GalleryRules.access(33, false, false, false, true));
    }

    @Test
    public void android14UserSelectedIsPartial() {
        assertEquals(GalleryRules.PARTIAL, GalleryRules.access(34, false, false, true, false));
        // 13 上没有这一档
        assertEquals(GalleryRules.DENIED, GalleryRules.access(33, false, false, true, false));
        // 后来全部允许了：算全部
        assertEquals(GalleryRules.FULL, GalleryRules.access(34, true, true, true, false));
    }

    @Test
    public void android12AndEarlierLookAtStorage() {
        assertEquals(GalleryRules.FULL, GalleryRules.access(32, false, false, false, true));
        assertEquals(GalleryRules.DENIED, GalleryRules.access(26, true, true, true, false));
    }

    @Test
    public void idsRoundTripAndRejectAnythingElse() {
        GalleryRules.Parsed photo = GalleryRules.parse(GalleryRules.id(false, 123));
        assertFalse(photo.video);
        assertEquals(123, photo.mediaId);
        assertTrue(GalleryRules.parse("v45").video);
        assertNull(GalleryRules.parse(null));
        assertNull(GalleryRules.parse(""));
        assertNull(GalleryRules.parse("x1"));
        assertNull(GalleryRules.parse("i"));
        assertNull(GalleryRules.parse("i1/../2"));
        assertNull(GalleryRules.parse("i-1"));
    }

    @Test
    public void sizesStayInRange() {
        assertEquals(1, GalleryRules.pageSize(0));
        assertEquals(GalleryRules.MAX_PAGE, GalleryRules.pageSize(10_000));
        assertEquals(GalleryRules.MAX_CHUNK, GalleryRules.chunkSize(Integer.MAX_VALUE));
        assertEquals(GalleryRules.MIN_THUMB, GalleryRules.thumbSize(1));
        assertEquals(256, GalleryRules.thumbSize(256));
    }

    @Test
    public void mimeTypeFallsBackToTheExtension() {
        assertEquals("image/heic", GalleryRules.mimeType(null, "IMG_1.HEIC", false));
        assertEquals("video/quicktime", GalleryRules.mimeType("", "a.mov", true));
        assertEquals("image/png", GalleryRules.mimeType("image/png", "x", false));
        assertEquals("video/mp4", GalleryRules.mimeType(null, null, true));
        assertEquals("image/jpeg", GalleryRules.mimeType(null, "noext", false));
    }
}
