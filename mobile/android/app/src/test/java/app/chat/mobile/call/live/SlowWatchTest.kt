package app.chat.mobile.call.live

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

/** 美颜处理太慢的判断：刚开始几帧不算，平均慢了才报，只报一次 */
class SlowWatchTest {

    @Test
    fun fastFramesNeverReport() {
        val watch = SlowWatch()
        repeat(500) { assertFalse(watch.add(8.0)) }
    }

    @Test
    fun slowWarmupFramesDoNotCount() {
        val watch = SlowWatch(warmup = 30)
        repeat(30) { assertFalse(watch.add(500.0)) }
        repeat(200) { assertFalse(watch.add(10.0)) }
    }

    @Test
    fun steadySlowFramesReportOnce() {
        val watch = SlowWatch(warmup = 30, slowMs = 45.0)
        val reports = (1..300).count { watch.add(80.0) }
        assertEquals(1, reports)
    }

    @Test
    fun oneSlowFrameIsNotEnough() {
        val watch = SlowWatch(warmup = 30, slowMs = 45.0)
        repeat(100) { watch.add(10.0) }
        assertFalse(watch.add(120.0))
        repeat(100) { assertFalse(watch.add(10.0)) }
    }
}
