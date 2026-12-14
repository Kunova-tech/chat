package app.chat.mobile.call.live

import java.util.Base64
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** 原生通话画面：排法、视频上限、网格列数、时间、头像的字、入场券过期、LiveKit 地址（和网页 CallView 一样） */
class CallLayoutTest {

    private fun seat(id: String, local: Boolean = false, video: Boolean = false, screen: Boolean = false) =
        CallLayout.Seat(id, local, video, screen)

    @Test
    fun oneToOneIsOtherBigAndMeSmall() {
        val a = CallLayout.arrange(listOf(seat("me", local = true), seat("wang")))
        assertEquals("wang", a.main)
        assertEquals("me", a.pip)
        assertTrue(a.grid.isEmpty())
        assertNull(a.screen)
    }

    @Test
    fun threeOrMoreIsGridOfOthersWithMeInTheCorner() {
        val a = CallLayout.arrange(listOf(seat("me", local = true), seat("a"), seat("b")))
        assertNull(a.main)
        assertEquals("me", a.pip)
        assertEquals(listOf("a", "b"), a.grid)
    }

    @Test
    fun aloneIsJustMe() {
        val a = CallLayout.arrange(listOf(seat("me", local = true)))
        assertEquals(listOf("me"), a.grid)
        assertNull(a.pip)
    }

    @Test
    fun screenShareTakesTheMainSpot() {
        val a = CallLayout.arrange(listOf(seat("me", local = true), seat("a", screen = true), seat("b")))
        assertEquals("a", a.screen)
        assertEquals(listOf("me", "a", "b"), a.grid)
        assertNull(a.pip)
    }

    @Test
    fun tapTheSmallPictureToSwapOneToOne() {
        val a = CallLayout.arrange(listOf(seat("me", local = true), seat("wang")))
        val swapped = CallLayout.focus(a, CallLayout.tapped(a, a, "me"))
        assertEquals("me", swapped.main)
        assertEquals("wang", swapped.pip)
        // 再点小画面（现在是对方）或者大画面，都换回来
        assertNull(CallLayout.tapped(a, swapped, "wang"))
        assertNull(CallLayout.tapped(a, swapped, "me"))
        assertEquals(a, CallLayout.focus(a, null))
    }

    @Test
    fun tapSomeoneInTheGridToFillTheScreen() {
        val a = CallLayout.arrange(listOf(seat("me", local = true), seat("a"), seat("b")))
        val focused = CallLayout.focus(a, CallLayout.tapped(a, a, "b"))
        assertEquals("b", focused.main)
        assertEquals("me", focused.pip)
        assertTrue(focused.grid.isEmpty())
        // 点大画面回到网格；点的人走了也回到默认
        assertNull(CallLayout.tapped(a, focused, "b"))
        val left = CallLayout.arrange(listOf(seat("me", local = true), seat("a"), seat("c")))
        assertEquals(left, CallLayout.focus(left, "b"))
    }

    @Test
    fun tappingDoesNothingWhileSomeoneShares() {
        val a = CallLayout.arrange(listOf(seat("me", local = true), seat("a", screen = true)))
        assertNull(CallLayout.tapped(a, a, "a"))
        assertEquals(a, CallLayout.focus(a, "a"))
    }

    @Test
    fun atMostNineVideos() {
        val people = (1..12).map { seat("u$it", video = it != 3) }
        val allowed = CallLayout.videoAllowed(people)
        assertEquals(9, allowed.size)
        assertFalse(allowed.contains("u3"))
        assertTrue(allowed.contains("u10"))
        assertFalse(allowed.contains("u11"))
    }

    @Test
    fun gridColumnsLikeTheWebPage() {
        assertEquals(1, CallLayout.gridColumns(1))
        assertEquals(2, CallLayout.gridColumns(2))
        assertEquals(2, CallLayout.gridColumns(4))
        assertEquals(3, CallLayout.gridColumns(5))
        assertEquals(3, CallLayout.gridColumns(9))
        assertEquals(4, CallLayout.gridColumns(10))
    }

    @Test
    fun clock() {
        assertEquals("00:00", CallLayout.clock(-5))
        assertEquals("03:12", CallLayout.clock(192))
        assertEquals("1:02:03", CallLayout.clock(3723))
    }

    @Test
    fun initialKeepsEmojiWhole() {
        assertEquals("王", CallLayout.initial(" 王芳"))
        assertEquals("A", CallLayout.initial("ana"))
        assertEquals("😀", CallLayout.initial("😀 smile"))
        assertEquals("?", CallLayout.initial("  "))
    }

    @Test
    fun avatarColorIsStable() {
        assertEquals(CallLayout.avatarColor("u1"), CallLayout.avatarColor("u1"))
    }

    private fun jwt(payload: String): String {
        val enc = Base64.getUrlEncoder().withoutPadding()
        return enc.encodeToString("{}".toByteArray()) + "." + enc.encodeToString(payload.toByteArray()) + ".sig"
    }

    @Test
    fun tokenExpiry() {
        val now = 1_800_000_000_000L
        assertTrue(CallLayout.tokenExpired(jwt("""{"exp":1700000000}"""), now))
        assertFalse(CallLayout.tokenExpired(jwt("""{"exp":1900000000}"""), now))
        // 读不出来当成没过期
        assertFalse(CallLayout.tokenExpired("nonsense", now))
        assertFalse(CallLayout.tokenExpired(jwt("""{"sub":"x"}"""), now))
    }

    @Test
    fun livekitLocalhostBecomesTheSiteHost() {
        assertEquals("ws://10.0.2.2:7880", CallLayout.livekitUrlFor("ws://localhost:7880", "10.0.2.2"))
        assertEquals("wss://lk.example.com", CallLayout.livekitUrlFor("wss://lk.example.com", "chat.example.com"))
        assertEquals("ws://localhost:7880", CallLayout.livekitUrlFor("ws://localhost:7880", "localhost"))
        assertEquals("ws://localhostx:7880", CallLayout.livekitUrlFor("ws://localhostx:7880", "10.0.2.2"))
    }

    @Test
    fun avatarsOnlyFromTheSite() {
        assertEquals("https://chat.example.com/api/users/u1/avatar", CallLayout.siteUrl("https://chat.example.com", "/api/users/u1/avatar"))
        assertNull(CallLayout.siteUrl("https://chat.example.com", "https://evil.example.net/a.png"))
        assertNull(CallLayout.siteUrl("https://chat.example.com", "http://chat.example.com/a.png"))
        assertNull(CallLayout.siteUrl(null, "/a.png"))
    }
}
