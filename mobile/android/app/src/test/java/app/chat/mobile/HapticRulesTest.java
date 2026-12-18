package app.chat.mobile;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class HapticRulesTest {
    @Test
    public void readyIsALighterBuzzThanPress() {
        assertTrue(HapticRules.millisFor("ready") < HapticRules.millisFor("press"));
    }

    @Test
    public void unknownKindsBuzzLikeAPress() {
        assertEquals(HapticRules.millisFor("press"), HapticRules.millisFor("whatever"));
        assertEquals(HapticRules.millisFor("press"), HapticRules.millisFor(null));
    }
}
