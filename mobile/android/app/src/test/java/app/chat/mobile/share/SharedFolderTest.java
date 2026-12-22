package app.chat.mobile.share;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.io.File;
import java.io.IOException;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

/** 又分享进来一次时，上一次还在传的文件要留着；放了一天以上的才删 */
public class SharedFolderTest {

    @Rule
    public TemporaryFolder folder = new TemporaryFolder();

    @Test
    public void keepsRecentFilesAndDeletesOldOnes() throws IOException {
        long now = 1_800_000_000_000L;
        File uploading = folder.newFile("uploading");
        File old = folder.newFile("old");
        assertTrue(uploading.setLastModified(now - 60 * 60 * 1000));
        assertTrue(old.setLastModified(now - SharedFolder.KEEP_MS - 1000));

        SharedFolder.clearOld(folder.getRoot(), now);

        assertTrue(uploading.exists());
        assertFalse(old.exists());
    }

    @Test
    public void aMissingFolderIsFine() {
        SharedFolder.clearOld(new File(folder.getRoot(), "none"), 0);
    }
}
