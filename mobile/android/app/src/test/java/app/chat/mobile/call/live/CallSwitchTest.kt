package app.chat.mobile.call.live

import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** 通话里麦克风、摄像头开不开：想不想开、给没给权限、真的做成了没有，三件事分开算 */
class CallSwitchTest {

    /** 假的 LiveKit：记下每次叫它开还是关，前几次可以说没做成 */
    private class Room(var failures: Int = 0, var connected: Boolean = true) {
        val asked = mutableListOf<Boolean>()
        /** 正在做的时候发生的事（比如他又点了一下） */
        var meanwhile: () -> Unit = {}

        fun settle(switch: CallSwitch) = runBlocking {
            switch.settle({ connected }) { on ->
                asked.add(on)
                meanwhile()
                if (failures > 0) {
                    failures--
                    false
                } else {
                    true
                }
            }
        }
    }

    private fun mic(allowed: Boolean) = CallSwitch(waits = true, retryMs = 0).apply {
        begin(true)
        allow(allowed)
    }

    private fun camera(video: Boolean, allowed: Boolean) = CallSwitch(waits = false, retryMs = 0).apply {
        begin(video)
        allow(allowed)
    }

    // ---------- 想不想开、给没给权限 ----------

    @Test
    fun allowingLaterOpensIt() {
        val mic = mic(allowed = false)
        assertFalse(mic.on)
        assertTrue(mic.denied)

        mic.allow(true)
        assertTrue(mic.on)
        assertFalse(mic.denied)
    }

    @Test
    fun tappingWithoutPermissionAsksEveryTime() {
        // 点一下、在框里点允许：打开，不是点成关掉
        val once = mic(allowed = false)
        assertFalse(once.toggle())
        once.allow(true)
        assertTrue(once.on)

        val mic = mic(allowed = false)
        assertFalse(mic.toggle())
        assertFalse(mic.toggle())
        assertFalse(mic.on)
        assertTrue(mic.denied)
        // 点几次都是「想开」，不会点成关掉：权限一到就开
        mic.allow(true)
        assertTrue(mic.on)
    }

    @Test
    fun turnedOffByMyselfStaysOff() {
        val mic = mic(allowed = true)
        assertTrue(mic.toggle())
        assertFalse(mic.on)
        assertFalse(mic.denied)
        // 回到通话画面会再报一次权限，不能替我取消静音
        mic.allow(true)
        assertFalse(mic.on)
        assertTrue(mic.toggle())
        assertTrue(mic.on)
    }

    @Test
    fun aVoiceCallNeverOpensTheCameraByItself() {
        val camera = camera(video = false, allowed = false)
        // 语音通话不用摄像头：没有权限也不提示，给了权限也不自己开
        assertFalse(camera.denied)
        camera.allow(true)
        assertFalse(camera.on)
        assertTrue(camera.toggle())
        assertTrue(camera.on)
    }

    @Test
    fun allowingTheCameraInTheDialogTurnsItOn() {
        val camera = camera(video = false, allowed = false)
        assertFalse(camera.toggle())
        camera.allow(true)
        assertTrue(camera.on)
        assertFalse(camera.denied)
    }

    @Test
    fun aRefusedCameraStaysOffWhenAllowedLater() {
        val camera = camera(video = false, allowed = false)
        assertFalse(camera.toggle())
        camera.allow(false)
        assertTrue(camera.denied)
        // 一次拒绝会报两遍（框关了一遍，回到画面又一遍）：提示要留着
        camera.allow(false)
        assertTrue(camera.denied)
        // 后来在聊天里拍照给了权限，再回到通话：提示收起来，但不能自己打开让大家看到他
        camera.allow(true)
        assertFalse(camera.denied)
        assertFalse(camera.on)
        assertTrue(camera.toggle())
        assertTrue(camera.on)
    }

    @Test
    fun aCameraRefusedAtTheStartOfAVideoCallNeedsATap() {
        val camera = camera(video = true, allowed = false)
        assertTrue(camera.denied)
        // 没权限时点它是去要权限，不是关掉（以前第一下白点）
        assertFalse(camera.toggle())
        camera.allow(false)
        camera.allow(true)
        assertFalse(camera.on)
        assertTrue(camera.toggle())
        assertTrue(camera.on)
    }

    @Test
    fun aTapThenAllowOpensACameraRefusedAtTheStart() {
        val camera = camera(video = true, allowed = false)
        assertFalse(camera.toggle())
        camera.allow(true)
        assertTrue(camera.on)
        assertFalse(camera.denied)
    }

    @Test
    fun leavingWithoutAnsweringIsLikeNotTapping() {
        // 点了摄像头，权限框没点就走开，去聊天里拍照给了权限：回来不能自己打开
        val camera = camera(video = false, allowed = false)
        assertFalse(camera.toggle())
        camera.unanswered()
        camera.allow(true)
        assertFalse(camera.on)

        // 麦克风照样等着：给了就开
        val mic = mic(allowed = false)
        mic.unanswered()
        mic.allow(true)
        assertTrue(mic.on)

        // 已经开着的摄像头，不会因为别的框没回答就关掉
        val open = camera(video = true, allowed = true)
        open.unanswered()
        assertTrue(open.on)
    }

    @Test
    fun theNextCallWaitsForItsOwnScreen() {
        val refused = camera(video = true, allowed = false)
        refused.begin(false)
        assertFalse(refused.denied)

        val mic = mic(allowed = true)
        Room().settle(mic)
        mic.toggle()
        // 上一通里静音了不带到下一通；通话画面还没打开、没报权限之前也先不开
        mic.begin(true)
        assertFalse(mic.on)
        assertFalse(mic.denied)
        mic.allow(true)
        assertTrue(mic.on)
        assertFalse(mic.settled)
    }

    // ---------- 真的去开关 ----------

    @Test
    fun oneTryIsEnoughWhenItWorks() {
        val mic = mic(allowed = true)
        val room = Room()
        room.settle(mic)
        assertEquals(listOf(true), room.asked)
        assertTrue(mic.settled)
        // 没变化就不再动：重新连上以后 LiveKit 自己会把原来开着的接回来，再叫它开一次会开出两条
        room.settle(mic)
        assertEquals(listOf(true), room.asked)
    }

    @Test
    fun triesAgainUntilItReallyOpened() {
        val mic = mic(allowed = true)
        val room = Room(failures = 3)
        room.settle(mic)
        assertEquals(listOf(true, true, true, true), room.asked)
        assertTrue(mic.settled)
        assertTrue(mic.on)
    }

    @Test
    fun theLastTapWins() {
        val mic = mic(allowed = true)
        val room = Room()
        // 正在开的时候又点了静音：开完要马上关掉
        room.meanwhile = { if (room.asked.size == 1) mic.toggle() }
        room.settle(mic)
        assertEquals(listOf(true, false), room.asked)
        assertTrue(mic.settled)
        assertFalse(mic.on)
    }

    @Test
    fun waitsForTheConnection() {
        val mic = mic(allowed = true)
        val room = Room(connected = false)
        room.settle(mic)
        assertEquals(emptyList<Boolean>(), room.asked)
        assertFalse(mic.settled)

        // 试到一半断线：先停下，连上后再来
        room.connected = true
        room.failures = 100
        room.meanwhile = { if (room.asked.size == 2) room.connected = false }
        room.settle(mic)
        assertEquals(listOf(true, true), room.asked)
        assertTrue(mic.on)

        room.connected = true
        room.failures = 0
        room.settle(mic)
        assertTrue(mic.settled)
    }

    @Test
    fun givesUpSoTheButtonTellsTheTruth() {
        val camera = camera(video = true, allowed = true)
        val room = Room(failures = 1000)
        room.settle(camera)
        assertEquals(CallSwitch.TRIES, room.asked.size)
        // 一直开不了：按钮退回「打开」，自己再点还能试
        assertFalse(camera.on)
        assertFalse(camera.denied)
        room.failures = 0
        assertTrue(camera.toggle())
        room.settle(camera)
        assertTrue(camera.on)
        assertTrue(camera.settled)
    }

    @Test
    fun doesNotGiveUpBeforeLiveKit() {
        // LiveKit 断线后自己重连最多 60 秒，这期间开不成是正常的
        assertTrue((CallSwitch.TRIES - 1) * CallSwitch.RETRY_MS > 60_000)
        // 真的隔着时间试，不是一口气试完
        val mic = CallSwitch(waits = true, retryMs = 20).apply {
            begin(true)
            allow(true)
        }
        val began = System.nanoTime()
        Room(failures = 3).settle(mic)
        assertTrue(System.nanoTime() - began >= 60_000_000)
    }

    @Test
    fun joiningTheRoomAgainOpensItAgain() {
        val mic = mic(allowed = true)
        val room = Room()
        room.settle(mic)
        mic.forget()
        room.settle(mic)
        assertEquals(listOf(true, true), room.asked)
    }
}
