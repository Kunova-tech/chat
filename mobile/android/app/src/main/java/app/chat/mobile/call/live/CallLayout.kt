package app.chat.mobile.call.live

import java.util.Base64
import java.util.Locale
import org.json.JSONObject

/**
 * 原生通话画面里不依赖安卓的规则（有 JUnit 测试），和网页 calls/CallView.tsx 一样：
 * 怎么排画面、谁的视频能显示、网格几列、时间怎么写、入场券过期没有。
 */
object CallLayout {

    /** 同时最多显示几个视频画面，其余的人只显示头像（和网页一样：最多 20 人、9 个画面） */
    const val MAX_VIDEO_TILES = 9

    /** 排画面要知道的：谁、是不是自己、开没开摄像头、在不在共享屏幕 */
    data class Seat(val userId: String, val isLocal: Boolean, val hasVideo: Boolean, val hasScreen: Boolean)

    /**
     * 排法：有人共享屏幕时屏幕占主位置（下面一排小画面是所有人）；一对一是对方大、自己小；
     * 三人以上是别人的网格，自己是右下角的小画面
     */
    data class Arrangement(val screen: String?, val main: String?, val pip: String?, val grid: List<String>)

    @JvmStatic
    fun arrange(people: List<Seat>): Arrangement {
        val sharer = people.firstOrNull { it.hasScreen }
        if (sharer != null) return Arrangement(sharer.userId, null, null, people.map { it.userId })
        if (people.size == 2) {
            val other = people.firstOrNull { !it.isLocal } ?: people[1]
            val me = people.first { it !== other }
            return Arrangement(null, other.userId, me.userId, emptyList())
        }
        val me = people.firstOrNull { it.isLocal }
        if (people.size >= 3 && me != null) {
            return Arrangement(null, null, me.userId, people.filter { it !== me }.map { it.userId })
        }
        return Arrangement(null, null, null, people.map { it.userId })
    }

    /**
     * 点了谁就放大谁（[focus] 是被点的人，null 是默认排法）：一对一时点小画面，大小对调；
     * 三人以上点网格里的谁，谁铺满屏（自己还是右下角的小画面）。有人共享屏幕时不变；点的人走了也回到默认
     */
    @JvmStatic
    fun focus(a: Arrangement, focus: String?): Arrangement {
        if (focus == null || a.screen != null) return a
        if (a.main != null && a.pip == focus) return Arrangement(null, a.pip, a.main, emptyList())
        if (a.main == null && a.grid.size > 1 && focus in a.grid) return Arrangement(null, focus, a.pip, emptyList())
        return a
    }

    /** 点了画面以后放大谁：点大画面回到默认；点了没变化的也回到默认 */
    @JvmStatic
    fun tapped(a: Arrangement, shown: Arrangement, id: String): String? {
        if (id == shown.main) return null
        return if (focus(a, id) == a) null else id
    }

    /** 哪些人的视频能显示：按顺序最多 9 个 */
    @JvmStatic
    fun videoAllowed(people: List<Seat>): Set<String> =
        people.filter { it.hasVideo }.take(MAX_VIDEO_TILES).map { it.userId }.toSet()

    /** 网格几列：按人数取一个接近正方形的排法 */
    @JvmStatic
    fun gridColumns(count: Int): Int = when {
        count <= 1 -> 1
        count <= 4 -> 2
        count <= 9 -> 3
        else -> 4
    }

    /** 03:12、1:02:03 */
    @JvmStatic
    fun clock(seconds: Long): String {
        val s = maxOf(0L, seconds)
        val h = s / 3600
        val m = (s % 3600) / 60
        val sec = s % 60
        return if (h > 0) String.format(Locale.ROOT, "%d:%02d:%02d", h, m, sec)
        else String.format(Locale.ROOT, "%02d:%02d", m, sec)
    }

    /** 名字的头一个字（头像里显示）：中文取第一个字，英文取第一个字母大写；表情不会被切成两半 */
    @JvmStatic
    fun initial(name: String): String {
        val trimmed = name.trim()
        if (trimmed.isEmpty()) return "?"
        val end = trimmed.offsetByCodePoints(0, 1)
        return trimmed.substring(0, end).uppercase(Locale.ROOT)
    }

    /** 按 id 给头像配一个底色（同一个人每次一样） */
    @JvmStatic
    fun avatarColor(seed: String): Int {
        val colors = intArrayOf(0xff7357dc.toInt(), 0xff2f9e62.toInt(), 0xffd9822b.toInt(), 0xff3b82c4.toInt(), 0xffc2477a.toInt(), 0xff5b6bd6.toInt())
        var hash = 0
        for (ch in seed) hash = hash * 31 + ch.code
        return colors[Math.floorMod(hash, colors.size)]
    }

    /** LiveKit 入场券（JWT）是不是已经过期；读不出来当成没过期（和网页 tokenExpired 一样） */
    @JvmStatic
    fun tokenExpired(token: String, nowMs: Long): Boolean {
        return try {
            val part = token.split('.').getOrNull(1) ?: return false
            val json = JSONObject(String(Base64.getUrlDecoder().decode(part.trimEnd('='))))
            if (!json.has("exp")) return false
            json.getLong("exp") * 1000 <= nowMs
        } catch (e: Exception) {
            false
        }
    }

    /**
     * LiveKit 地址里的主机是 localhost / 127.0.0.1 时换成网站的主机名（开发时后端配的是 localhost，
     * 模拟器 10.0.2.2、局域网里的手机要连电脑）。网页那边 livekitUrlFor 已经换过，这里再兜一次底
     */
    @JvmStatic
    fun livekitUrlFor(url: String, siteHost: String?): String {
        if (siteHost.isNullOrEmpty() || siteHost == "localhost" || siteHost == "127.0.0.1") return url
        return url.replace(Regex("^(wss?://)(?:localhost|127\\.0\\.0\\.1)(?=[:/]|$)"), "$1$siteHost")
    }

    /** 头像地址只认本站：站内路径拼上网站地址；完整地址要和网站同一个协议、主机 */
    @JvmStatic
    fun siteUrl(origin: String?, path: String): String? {
        if (origin.isNullOrEmpty()) return null
        return try {
            val base = java.net.URL(origin)
            val full = java.net.URL(base, path)
            if (full.host != base.host || full.protocol != base.protocol) null else full.toString()
        } catch (e: Exception) {
            null
        }
    }
}
