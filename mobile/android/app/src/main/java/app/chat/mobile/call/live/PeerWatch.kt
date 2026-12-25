package app.chat.mobile.call.live

/**
 * 私聊通话里对方是不是断线了：服务器等他 30 秒（ADR-0022），这期间画面写「对方网络断了，正在重连…」。
 * 和网页 CallView 的 usePeerAway 一样：来过又不见了一会儿才算，闪断一下、对方正常挂断（紧接着通话就结束）时不闪这行字。
 */
internal class PeerWatch(private val direct: Boolean) {

    /** 对方来过：之后不在就不是「等别人加入」了 */
    var seen = false
        private set
    private var goneAt = 0L

    /** here：对方在房间里；lost：LiveKit 说他的网络断了；connected：自己连着。返回要不要写「正在重连」 */
    fun away(here: Boolean, lost: Boolean, connected: Boolean, now: Long): Boolean {
        if (!direct) return false
        if (here) seen = true
        if (!seen || !connected || (here && !lost)) {
            goneAt = 0
            return false
        }
        if (goneAt == 0L) goneAt = now
        return now - goneAt >= AWAY_MS
    }

    companion object {
        const val AWAY_MS = 1500L
    }
}
