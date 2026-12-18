package app.chat.mobile;

import static org.junit.Assert.assertEquals;

import android.view.HapticFeedbackConstants;
import org.junit.Test;

public class HapticRulesTest {
    @Test
    public void readyUsesTheThresholdFeelWhereTheSystemHasIt() {
        assertEquals(HapticFeedbackConstants.GESTURE_THRESHOLD_ACTIVATE, HapticRules.feedbackFor("ready", 34));
        assertEquals(HapticFeedbackConstants.CONFIRM, HapticRules.feedbackFor("ready", 30));
        assertEquals(HapticFeedbackConstants.VIRTUAL_KEY, HapticRules.feedbackFor("ready", 26));
    }

    @Test
    public void pressAndUnknownKindsFeelLikeALongPress() {
        assertEquals(HapticFeedbackConstants.LONG_PRESS, HapticRules.feedbackFor("press", 34));
        assertEquals(HapticFeedbackConstants.LONG_PRESS, HapticRules.feedbackFor("whatever", 26));
        assertEquals(HapticFeedbackConstants.LONG_PRESS, HapticRules.feedbackFor(null, 26));
    }
}
