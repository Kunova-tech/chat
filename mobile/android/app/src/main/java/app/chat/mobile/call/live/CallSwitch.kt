package app.chat.mobile.call.live

import kotlinx.coroutines.delay

/**
 * 通话里的一个开关：麦克风或者摄像头。规则放在这里（不碰系统，有单元测试），真的去开关在 CallSession。三件事分开记：
 *
 * - 他想不想开。自己静音了的，不能因为有了权限就替他打开
 * - 系统给没给权限。可能到通话中途才给（第一次点了不允许，后来去手机设置里补上）
 * - 真的做成了没有。网络正好断了 LiveKit 会说没开成，这时不再试的话，按钮写着开了，对方却听不到
 *
 * [waits]：没给权限时还记不记着他想开。麦克风记着，权限一到就开：打电话就是要说话。摄像头不记：
 * 以后为了别的事（比如在聊天里拍照）给了权限，也要他自己再点一下，不能突然让大家看到他
 */
class CallSwitch(private val waits: Boolean, private val retryMs: Long = RETRY_MS) {

    private var wanted = false
    private var allowed = false
    /** 最后做成的是开还是关；null 是还没做，或者没做成 */
    private var done: Boolean? = null

    /** 想开，系统没给：画面上提示去设置里开 */
    var denied = false
        private set

    /** 该不该开着 */
    val on: Boolean get() = wanted && allowed

    /** 已经和该有的一样，不用再动 */
    val settled: Boolean get() = done == on

    /** 新的一通电话，一开始想不想开。等这一通的画面打开、报了权限才真的开 */
    fun begin(wanted: Boolean) {
        this.wanted = wanted
        allowed = false
        denied = false
        done = null
    }

    /** 重新进了一次房间：以前开的都没了 */
    fun forget() {
        done = null
    }

    /** 系统现在给没给权限（权限框点完、每次回到通话画面都报一次） */
    fun allow(allowed: Boolean) {
        this.allowed = allowed
        denied = !allowed && (denied || wanted)
        if (denied && !waits) wanted = false
    }

    /** 权限框开着，没点就走开了：摄像头当他没点过，以后为别的事给了权限也不会自己打开 */
    fun unanswered() {
        if (!waits && !allowed) wanted = false
    }

    /** 点了按钮。没有权限时返回 false：记下他想开，由界面去要权限 */
    fun toggle(): Boolean {
        wanted = !allowed || !wanted
        return allowed
    }

    /**
     * 去开关，直到和该有的一样。没做成就隔几秒再试；中途他又点了，按最后一次的来。没连着就先停下，连上后再叫一次。
     *
     * 连着却一直不行，就当他没开：按钮退回去，他可以自己再点
     */
    suspend fun settle(connected: () -> Boolean, set: suspend (Boolean) -> Boolean) {
        var tries = 0
        while (connected() && !settled) {
            val next = on
            done = if (set(next)) next else null
            if (done != null) continue
            if (++tries == TRIES) {
                wanted = false
                return
            }
            delay(retryMs)
        }
    }

    companion object {
        /** 每次隔 3 秒，至少试一分半：网络断了 LiveKit 自己会重连一分多钟，不能比它先放弃 */
        const val TRIES = 30
        const val RETRY_MS = 3_000L
    }
}
