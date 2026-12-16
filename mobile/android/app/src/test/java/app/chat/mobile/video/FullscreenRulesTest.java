package app.chat.mobile.video;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/** 看视频全屏：横拍的转横屏，竖拍的、问不到的不动 */
public class FullscreenRulesTest {

    @Test
    public void wideVideosTurnTheScreen() {
        assertTrue(FullscreenRules.landscape("[1280,720]"));
        assertTrue(FullscreenRules.landscape(" [1920, 1080] "));
    }

    @Test
    public void tallAndSquareVideosStayAsTheyAre() {
        assertFalse(FullscreenRules.landscape("[720,1280]"));
        assertFalse(FullscreenRules.landscape("[720,720]"));
    }

    @Test
    public void nothingToMeasureLeavesItAlone() {
        assertFalse(FullscreenRules.landscape(null));
        assertFalse(FullscreenRules.landscape("null"));
        assertFalse(FullscreenRules.landscape(""));
        assertFalse(FullscreenRules.landscape("[0,0]"));
        assertFalse(FullscreenRules.landscape("[1280]"));
        assertFalse(FullscreenRules.landscape("[\"a\",\"b\"]"));
    }

    @Test
    public void askAgainUntilThePageKnowsTheSize() {
        assertTrue(FullscreenRules.known("[720,1280]"));
        assertFalse(FullscreenRules.known("null"));
        assertFalse(FullscreenRules.known("[0,0]"));
    }
}
