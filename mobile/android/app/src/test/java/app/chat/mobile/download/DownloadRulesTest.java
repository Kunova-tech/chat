package app.chat.mobile.download;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/** 网页里点「下载」：外壳认文件名、选存到哪 */
public class DownloadRulesTest {

    @Test
    public void onlyWebLinks() {
        assertTrue(DownloadRules.canDownload("https://chat.kunzzgroup.com/api/files/abc?download=true"));
        assertTrue(DownloadRules.canDownload("http://10.0.2.2:5173/api/files/abc?download=true"));
        assertFalse(DownloadRules.canDownload("blob:https://chat.kunzzgroup.com/1234"));
        assertFalse(DownloadRules.canDownload("data:image/png;base64,AAAA"));
        assertFalse(DownloadRules.canDownload(null));
    }

    @Test
    public void plainAsciiName() {
        // iPhone 网页版发的照片一般叫 image.jpg / IMG_1234.jpeg
        assertEquals("IMG_1234.jpeg", DownloadRules.fileName("attachment; filename=\"IMG_1234.jpeg\""));
        assertEquals("image.jpg", DownloadRules.fileName("attachment; filename=image.jpg"));
    }

    @Test
    public void chineseNameFromExtendedForm() {
        // Spring 的 ContentDisposition.filename(name, UTF_8) 写成 filename*=UTF-8''…
        assertEquals("照片 1.jpg", DownloadRules.fileName("attachment; filename*=UTF-8''%E7%85%A7%E7%89%87%201.jpg"));
        assertEquals("照片.png", DownloadRules.fileName(
            "attachment; filename=\"=?UTF-8?Q?=E7=85=A7=E7=89=87.png?=\"; filename*=UTF-8''%E7%85%A7%E7%89%87.png"));
    }

    @Test
    public void noNameGivesNull() {
        assertNull(DownloadRules.fileName(null));
        assertNull(DownloadRules.fileName(""));
        assertNull(DownloadRules.fileName("attachment"));
    }

    @Test
    public void pathsAndOddCharactersAreStripped() {
        assertEquals("passwd", DownloadRules.fileName("attachment; filename=\"../../etc/passwd\""));
        assertEquals("a_b.txt", DownloadRules.fileName("attachment; filename=\"a:b.txt\""));
        assertEquals("hidden", DownloadRules.fileName("attachment; filename=\".hidden\""));
    }

    @Test
    public void imagesGoToPicturesVideosToMovies() {
        assertEquals(DownloadRules.Folder.PICTURES, DownloadRules.folder("image/jpeg", "image.jpg"));
        assertEquals(DownloadRules.Folder.PICTURES, DownloadRules.folder("image/heic", "IMG_1.HEIC"));
        assertEquals(DownloadRules.Folder.MOVIES, DownloadRules.folder("video/quicktime", "IMG_2.MOV"));
        assertEquals(DownloadRules.Folder.DOWNLOADS, DownloadRules.folder("application/pdf", "report.pdf"));
        assertEquals(DownloadRules.Folder.DOWNLOADS, DownloadRules.folder("application/zip", "files.zip"));
    }

    @Test
    public void unknownTypeFallsBackToExtension() {
        assertEquals(DownloadRules.Folder.PICTURES, DownloadRules.folder("application/octet-stream", "photo.JPG"));
        assertEquals(DownloadRules.Folder.MOVIES, DownloadRules.folder(null, "clip.mov"));
        assertEquals(DownloadRules.Folder.DOWNLOADS, DownloadRules.folder(null, null));
    }
}
