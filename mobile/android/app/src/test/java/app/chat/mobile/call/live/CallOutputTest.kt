package app.chat.mobile.call.live

import android.media.AudioDeviceInfo
import app.chat.mobile.call.live.CallOutput.EARPIECE
import app.chat.mobile.call.live.CallOutput.HEADSET
import app.chat.mobile.call.live.CallOutput.SPEAKER
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** 通话的声音走耳机、扬声器还是听筒 */
class CallOutputTest {

    private val phone = setOf(SPEAKER, EARPIECE)
    private val withHeadset = phone + HEADSET

    @Test
    fun headsetWinsInBothKindsOfCall() {
        assertEquals(HEADSET, CallOutput.pick(withHeadset, null, true))
        assertEquals(HEADSET, CallOutput.pick(withHeadset, null, false))
        assertEquals(SPEAKER, CallOutput.pick(phone, null, true))
        assertEquals(EARPIECE, CallOutput.pick(phone, null, false))
        // 平板没有听筒
        assertEquals(SPEAKER, CallOutput.pick(setOf(SPEAKER), null, false))
    }

    @Test
    fun myChoiceHoldsUntilThatDeviceIsGone() {
        assertEquals(SPEAKER, CallOutput.pick(withHeadset, SPEAKER, false))
        assertEquals(SPEAKER, CallOutput.pick(phone, HEADSET, true))
        assertEquals(EARPIECE, CallOutput.pick(phone, HEADSET, false))
    }

    @Test
    fun theButtonAlwaysLeadsBackToTheHeadset() {
        assertEquals(SPEAKER, CallOutput.next(withHeadset, HEADSET))
        assertEquals(HEADSET, CallOutput.next(withHeadset, SPEAKER))
        assertEquals(EARPIECE, CallOutput.next(phone, SPEAKER))
        assertEquals(SPEAKER, CallOutput.next(phone, EARPIECE))
        assertEquals(SPEAKER, CallOutput.next(setOf(SPEAKER), SPEAKER))
    }

    @Test
    fun usbHeadsetsCountWhateverTheyCallThemselves() {
        assertEquals(HEADSET, CallOutput.of(AudioDeviceInfo.TYPE_USB_HEADSET))
        assertEquals(HEADSET, CallOutput.of(AudioDeviceInfo.TYPE_USB_DEVICE))
        assertEquals(HEADSET, CallOutput.of(AudioDeviceInfo.TYPE_BLUETOOTH_SCO))
        assertNull(CallOutput.of(AudioDeviceInfo.TYPE_HDMI))
        assertTrue(CallOutput.rank(AudioDeviceInfo.TYPE_BLUETOOTH_SCO) < CallOutput.rank(AudioDeviceInfo.TYPE_WIRED_HEADSET))
    }
}
