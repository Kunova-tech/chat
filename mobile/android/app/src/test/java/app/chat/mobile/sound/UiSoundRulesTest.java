package app.chat.mobile.sound;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import android.media.AudioManager;
import org.junit.Test;

public class UiSoundRulesTest {
    @Test
    public void playsOnlyInRingModeWithTheRingVolumeUp() {
        assertTrue(UiSoundRules.shouldPlay(AudioManager.RINGER_MODE_NORMAL, 5));
        assertFalse(UiSoundRules.shouldPlay(AudioManager.RINGER_MODE_NORMAL, 0));
        assertFalse(UiSoundRules.shouldPlay(AudioManager.RINGER_MODE_VIBRATE, 5));
        assertFalse(UiSoundRules.shouldPlay(AudioManager.RINGER_MODE_SILENT, 5));
    }

    @Test
    public void knowsOnlyItsOwnSounds() {
        assertEquals("ui_refresh", UiSoundRules.rawName("refresh"));
        assertNull(UiSoundRules.rawName("../secret"));
        assertNull(UiSoundRules.rawName(null));
    }
}
