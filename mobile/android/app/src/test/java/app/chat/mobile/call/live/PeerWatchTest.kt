package app.chat.mobile.call.live

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PeerWatchTest {

    @Test
    fun waitingForTheFirstTimeIsNotReconnecting() {
        val watch = PeerWatch(true)
        assertFalse(watch.away(here = false, lost = false, connected = true, now = 1000))
        assertFalse(watch.away(here = false, lost = false, connected = true, now = 9000))
        assertFalse(watch.seen)
    }

    @Test
    fun saysSoOnlyAfterAMoment() {
        val watch = PeerWatch(true)
        watch.away(here = true, lost = false, connected = true, now = 1000)
        assertFalse(watch.away(here = false, lost = false, connected = true, now = 2000))
        assertFalse(watch.away(here = false, lost = false, connected = true, now = 3400))
        assertTrue(watch.away(here = false, lost = false, connected = true, now = 3500))
        assertFalse(watch.away(here = true, lost = false, connected = true, now = 4000))
        assertFalse(watch.away(here = false, lost = false, connected = true, now = 4500))
        assertTrue(watch.seen)
    }

    @Test
    fun lostNetworkCountsEvenBeforeHeIsRemoved() {
        val watch = PeerWatch(true)
        assertFalse(watch.away(here = true, lost = true, connected = true, now = 1000))
        assertTrue(watch.away(here = true, lost = true, connected = true, now = 2500))
        assertTrue(watch.away(here = false, lost = false, connected = true, now = 3000))
    }

    @Test
    fun notWhenIAmTheOneReconnectingNorInGroups() {
        val mine = PeerWatch(true)
        mine.away(here = true, lost = false, connected = true, now = 1000)
        assertFalse(mine.away(here = false, lost = false, connected = false, now = 9000))
        val group = PeerWatch(false)
        group.away(here = true, lost = false, connected = true, now = 1000)
        assertFalse(group.away(here = false, lost = false, connected = true, now = 9000))
    }
}
