package app.chat.mobile.call.live

import android.content.Context
import android.content.Intent
import android.os.SystemClock
import android.util.Log
import app.chat.mobile.call.OngoingCallService
import io.livekit.android.AudioOptions
import io.livekit.android.LiveKit
import io.livekit.android.LiveKitOverrides
import io.livekit.android.RoomOptions
import io.livekit.android.events.RoomEvent
import io.livekit.android.renderer.TextureViewRenderer
import io.livekit.android.room.Room
import io.livekit.android.room.participant.LocalParticipant
import io.livekit.android.room.participant.Participant
import io.livekit.android.room.participant.VideoTrackPublishOptions
import io.livekit.android.room.track.CameraPosition
import io.livekit.android.room.track.LocalAudioTrack
import io.livekit.android.room.track.LocalVideoTrack
import io.livekit.android.room.track.Track
import io.livekit.android.room.track.TrackException
import io.livekit.android.room.track.VideoTrack
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.joinAll
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

/**
 * 原生通话（ADR-0030）：连 LiveKit 房间、开关麦克风和摄像头、听筒 / 扬声器。整个 App 同时只有一个通话，放在这里，
 * 通话界面（NativeCallActivity）关了、变成画中画小窗、转屏重建都不影响连接。
 *
 * 进、出通话还是网页管（callStore：join 拿入场券、leave 告诉服务器）：网页拿到入场券后经 ChatShellPlugin.openNativeCall 交给这里；
 * 这里点了挂断告诉网页（Listener.onHangUp），网页再告诉服务器。对方挂断、通话结束由网页听到 call.ended 后调 end。
 * 日志里不写入场券、名字（ADR-0011 的意思：不记内容）。
 */
object CallSession {

    private const val TAG = "ChatNativeCall"

    /** 网页（经外壳插件）要知道的事 */
    interface Listener {
        /** 自己点了挂断：网页告诉服务器（callStore.hangUp） */
        fun onHangUp(callId: String)
        /** 连不上、入场券又过期了：网页重新 join 拿新的，再调 newToken */
        fun onNeedToken(callId: String)
        /** 房间里现在有谁（用户 id）：网页查名字、头像、部门后调 updatePeople */
        fun onParticipants(callId: String, userIds: List<String>)
        /** 第一次连上（网页的「通话中 · 03:12」从这时算） */
        fun onConnected(callId: String)
    }

    /** 网页给的通话信息 */
    data class Info(
        val callId: String,
        val conversationId: String,
        val video: Boolean,
        val url: String,
        val token: String,
        val title: String,
        val lang: String,
        /** 网站地址（https://chat.kunzzgroup.com），头像的站内路径拼在它后面 */
        val origin: String,
        /** 私聊的通话 */
        val direct: Boolean,
    )

    /** 网页查好的人：名字、头像地址（站内路径）、部门 */
    data class PersonInfo(val name: String, val avatarUrl: String?, val dept: String?)

    enum class State { CONNECTING, CONNECTED, RECONNECTING, FAILED }

    /** 画面上的一个人 */
    data class Person(
        val userId: String,
        val name: String,
        val isLocal: Boolean,
        val speaking: Boolean,
        val micOn: Boolean,
        val video: VideoTrack?,
        val screen: VideoTrack?,
        val avatarUrl: String?,
        val dept: String?,
    )

    /** 通话界面要画的全部东西 */
    data class Ui(
        val info: Info? = null,
        val state: State = State.CONNECTING,
        val people: List<Person> = emptyList(),
        val micOn: Boolean = true,
        val camOn: Boolean = false,
        /** 声音现在从哪儿出 */
        val output: CallOutput = CallOutput.EARPIECE,
        /** 第一次连上的时间（SystemClock.elapsedRealtime），没连上过是 0 */
        val connectedAt: Long = 0,
        /** 私聊里对方来过（不在时不写「等别人加入」）、对方断线了服务器正在等他（PeerWatch） */
        val peerSeen: Boolean = false,
        val peerAway: Boolean = false,
        /** 麦克风没给权限：界面上提示去设置里开 */
        val micDenied: Boolean = false,
        val camDenied: Boolean = false,
        /** 美颜开着（记在这台手机上，摄像头关着时也记着） */
        val beautyOn: Boolean = false,
        /** 这次通话里手机处理不过来，美颜被自动关掉了（界面上提示一次） */
        val beautySlow: Boolean = false,
    )

    @JvmStatic
    var listener: Listener? = null

    private val _ui = MutableStateFlow(Ui())
    val ui: StateFlow<Ui> = _ui

    private var scope: CoroutineScope? = null
    private var room: Room? = null
    private var speaker: CallSpeaker? = null
    private var appContext: Context? = null
    private var peerWatch = PeerWatch(false)
    private var people: Map<String, PersonInfo> = emptyMap()
    private var lastIds: List<String> = emptyList()
    private val mic = CallSwitch(waits = true)
    private val cam = CallSwitch(waits = false)
    private var micJob: Job? = null
    private var camJob: Job? = null
    private var closeJob: Job? = null
    private var recheckJob: Job? = null
    /** 正在发（或者正在开）的麦克风、摄像头 */
    private var micTrack: LocalAudioTrack? = null
    private var camTrack: LocalVideoTrack? = null
    private var front = true
    private var connectJob: Job? = null
    /** 装在摄像头上的美颜（第一次开摄像头时装上，之后开关只改 enabled，不用重开摄像头） */
    private var beauty: BeautyProcessor? = null

    /** 正在通话（不管界面开没开） */
    @JvmStatic
    fun active(): Boolean = _ui.value.info != null

    @JvmStatic
    fun callId(): String? = _ui.value.info?.callId

    /** 网页拿到入场券了：开始连。已经在这个通话里就只更新信息 */
    @JvmStatic
    fun start(context: Context, info: Info, known: Map<String, PersonInfo>) {
        val current = _ui.value.info
        if (current?.callId == info.callId && room != null) {
            people = known
            _ui.value = _ui.value.copy(info = current.copy(title = info.title, lang = info.lang))
            refresh()
            return
        }
        if (current != null) stopRoom()
        peerWatch = PeerWatch(info.direct)
        appContext = context.applicationContext
        people = known
        lastIds = emptyList()
        mic.begin(true)
        // 视频通话一开始就想开摄像头，语音通话点了按钮才开
        cam.begin(info.video)
        front = true
        _ui.value = Ui(info = info, camOn = false, output = if (info.video) CallOutput.SPEAKER else CallOutput.EARPIECE, beautyOn = beautyPref(context))
        // 通知栏常驻「通话中」（点了回到原生通话界面），切后台、锁屏时声音和摄像头不断
        OngoingCallService.start(context, info.video, true)
        scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
        // 和打电话一样：语音走听筒，视频走扬声器；插了耳机、连了蓝牙就走它们
        val sound = CallSpeaker(context, info.video) { _ui.value = _ui.value.copy(output = it) }
        speaker = sound
        room = LiveKit.create(
            context.applicationContext,
            RoomOptions(adaptiveStream = true, dynacast = true),
            LiveKitOverrides(audioOptions = AudioOptions(audioHandler = sound.handler)),
        )
        listen()
        connect(info.url, info.token)
    }

    private fun listen() {
        val r = room ?: return
        scope?.launch {
            r.events.events.collect { event ->
                when (event) {
                    is RoomEvent.Reconnecting -> setState(State.RECONNECTING)
                    is RoomEvent.Reconnected -> {
                        setState(State.CONNECTED)
                        // 断线时才给的权限、没开成的现在开；原来就开着的 LiveKit 自己会接回来
                        applyMedia()
                        recheckMic()
                    }
                    is RoomEvent.TrackUnpublished -> if (event.participant is LocalParticipant && !connected()) {
                        // 断太久，LiveKit 把整条线重建：原来静音的麦克风它不接回来，连上后还会把那一条拿掉。
                        // 下次开换一条新的，不然刚取消静音就被它拿掉，按钮写着开着，对方听不到
                        val old = micTrack
                        if (old != null && event.publication.track === old && event.publication.muted) {
                            micTrack = null
                            closeJob = scope?.launch { discard(old) }
                        }
                    }
                    is RoomEvent.TrackPublished -> if (event.participant is LocalParticipant) {
                        // 断线重连后 LiveKit 会把原来开着的再发一遍，它发完之前点的静音它不知道：
                        // 不再关一次的话，按钮写着静音，对方却还听得到
                        if (!mic.on) mic.forget()
                        if (!cam.on) cam.forget()
                        applyMedia()
                    }
                    is RoomEvent.TrackPublicationFailed -> {
                        // 重新发的时候又断了，LiveKit 就不管它了：我们接着试
                        if (event.track is LocalAudioTrack) {
                            // 正在开的那一次失败了，它自己会收拾、再试
                            if (micJob?.isActive != true) micTrack = null
                            mic.forget()
                        } else {
                            cam.forget()
                        }
                        applyMedia()
                    }
                    is RoomEvent.Disconnected -> if (_ui.value.info != null) setState(State.FAILED)
                    is RoomEvent.FailedToConnect -> setState(State.FAILED)
                    else -> {}
                }
                refresh()
            }
        }
        // 说话的人、音量这些没有每次都发事件：每半秒对一次
        scope?.launch {
            while (true) {
                delay(500)
                refresh()
            }
        }
    }

    private fun connect(url: String, token: String) {
        val r = room ?: return
        val callId = _ui.value.info?.callId ?: return
        setState(State.CONNECTING)
        connectJob?.cancel()
        connectJob = scope?.launch {
            try {
                r.connect(url, token)
                val first = _ui.value.connectedAt == 0L
                _ui.value = _ui.value.copy(
                    state = State.CONNECTED,
                    connectedAt = if (first) SystemClock.elapsedRealtime() else _ui.value.connectedAt,
                )
                if (first) listener?.onConnected(callId)
                // 点了「重试」的：原来的麦克风、摄像头断开时 LiveKit 已经收掉了，都重新开
                micTrack = null
                camTrack = null
                mic.forget()
                cam.forget()
                applyMedia()
                refresh()
            } catch (e: Exception) {
                Log.w(TAG, "connect failed: ${e.javaClass.simpleName}")
                setState(State.FAILED)
            }
        }
    }

    /** 重新连上以后过一会儿再看一眼：麦克风该开着，其实没在发（连着重建两次的，LiveKit 会漏掉），就再开一次。不然自己看不出来，对方一直听不到 */
    private fun recheckMic() {
        recheckJob?.cancel()
        recheckJob = scope?.launch {
            delay(RECHECK_MS)
            if (connected() && room?.localParticipant?.getTrackPublication(Track.Source.MICROPHONE) == null) {
                mic.forget()
                applyMedia()
            }
        }
    }

    /**
     * 系统现在给没给麦克风、摄像头权限。权限框点完时、每次回到通话界面时由界面来说（可能刚去手机设置里补上）。
     * 和上次一样就什么都不会变，画面也不重画
     */
    @JvmStatic
    fun permissions(micAllowed: Boolean, camAllowed: Boolean) {
        val info = _ui.value.info ?: return
        mic.allow(micAllowed)
        cam.allow(camAllowed)
        _ui.value = _ui.value.copy(micDenied = mic.denied, camDenied = cam.denied)
        // 前台服务只等 60 秒的权限，来晚了它不知道：叫它再看一次，不然切到后台、锁屏后麦克风会没声音
        appContext?.let { OngoingCallService.start(it, info.video, true) }
        applyMedia()
    }

    /** 权限框没点就走开了 */
    @JvmStatic
    fun unanswered() {
        mic.unanswered()
        cam.unanswered()
    }

    /** 按想要的和有的权限开关麦克风、摄像头（连上以后才开得了）。各开各的：摄像头慢，静音不能等它 */
    private fun applyMedia() {
        val lp = room?.localParticipant ?: return
        if (!connected()) return
        // 按钮马上变，不等做成：慢了的话，刚补完权限回来的人看到还是「取消静音」会再点一下，正好点成静音
        _ui.value = _ui.value.copy(micOn = mic.on, camOn = cam.on)
        // 静音、关摄像头先在手机上停，不等服务器：网络不好时一次要等十几秒，这期间不能还听得到、看得到他
        micTrack?.enabled = mic.on
        camTrack?.enabled = cam.on
        if (micJob?.isActive != true) micJob = settle(mic, "mic") {
            if (it && lp.getTrackPublication(Track.Source.MICROPHONE) == null) publishMic(lp) else lp.setMicrophoneEnabled(it)
        }
        if (camJob?.isActive != true) camJob = settle(cam, "camera") {
            if (it && lp.getTrackPublication(Track.Source.CAMERA) == null) publishCamera(lp) else lp.setCameraEnabled(it)
        }
    }

    private fun settle(switch: CallSwitch, name: String, set: suspend (Boolean) -> Boolean): Job? {
        if (switch.settled) return null
        return scope?.launch {
            switch.settle(::connected) {
                try {
                    set(it)
                } catch (e: CancellationException) {
                    // 挂断了：别接着往下开
                    throw e
                } catch (e: Exception) {
                    Log.w(TAG, "$name failed: ${e.javaClass.simpleName}")
                    false
                }
            }
            _ui.value = _ui.value.copy(micOn = mic.on, camOn = cam.on)
            refresh()
        }
    }

    private fun connected() = _ui.value.state == State.CONNECTED

    /** 静音、取消静音。没有麦克风权限时返回 false，由界面去要 */
    @JvmStatic
    fun toggleMic(): Boolean = mic.toggle().also { if (it) applyMedia() }

    /** 开关摄像头。没有摄像头权限时返回 false，由界面去要 */
    @JvmStatic
    fun toggleCam(): Boolean = cam.toggle().also { if (it) applyMedia() }

    @JvmStatic
    fun switchCamera() {
        val track = room?.localParticipant?.getTrackPublication(Track.Source.CAMERA)?.track as? LocalVideoTrack ?: return
        front = !front
        track.switchCamera(null, if (front) CameraPosition.FRONT else CameraPosition.BACK)
        refresh()
    }

    /** 开关美颜：记在这台手机上；摄像头开着就马上用上 */
    @JvmStatic
    fun toggleBeauty() {
        val on = !_ui.value.beautyOn
        appContext?.let { saveBeautyPref(it, on) }
        _ui.value = _ui.value.copy(beautyOn = on, beautySlow = false)
        beauty?.enabled = on
    }

    /**
     * 第一次开麦克风：和 setMicrophoneEnabled 一样，只是没开成时下次换一条新的。用同一条再试的话，
     * 如果上次服务器收到了、只是回答在断线时丢了，它不会再回答，每次都白等 20 秒，声音断断续续
     */
    private suspend fun publishMic(lp: LocalParticipant): Boolean {
        // 断线重连后 LiveKit 正在重新发的也是这一条：跟着它，不另开一条，不然对方听到两份
        val track = micTrack ?: lp.createAudioTrack().also { micTrack = it }
        var published = false
        // 它还没发完：这次不算，留着这一条，下次再看就发好了。这时丢掉的话，它发出去的是一条坏的，再怎么点都没声音
        var resending = false
        val listener = object : LocalParticipant.PublishListener {
            override fun onPublishFailure(exception: Exception) {
                resending = exception.cause is TrackException.DuplicateTrackException
            }
        }
        try {
            track.prewarm()
            track.start()
            published = lp.publishAudioTrack(track, publishListener = listener) || lp.getTrackPublication(Track.Source.MICROPHONE)?.track === track
        } finally {
            if (!published && !resending) {
                micTrack = null
                discard(track)
            }
        }
        return published
    }

    /** 没发布成的麦克风、摄像头没人管了，自己关掉。摄像头要等它开完才关得了，放在后台等，不卡住画面 */
    private suspend fun discard(track: Track) = withContext(NonCancellable + Dispatchers.IO) {
        try {
            if (track is LocalAudioTrack) track.stopPrewarm()
            track.stop()
            track.dispose()
        } catch (e: Exception) {
            Log.w(TAG, "track not closed: ${e.javaClass.simpleName}")
        }
    }

    /**
     * 第一次开摄像头：和 setCameraEnabled 一样建摄像头、开始拍、发布成「摄像头」，只是带上美颜处理器（美颜关着时原样交出去）。
     * 之后关了再开、换前后摄像头还是 setCameraEnabled / switchCamera。
     * 不用 restartTrack 装：它会换掉已经发布的轨道，LiveKit 的统计还在读旧的，App 会崩
     */
    private suspend fun publishCamera(lp: LocalParticipant): Boolean {
        val processor = BeautyProcessor { beautyTooSlow() }.also { it.enabled = _ui.value.beautyOn }
        val options = lp.videoTrackCaptureDefaults.copy(position = if (front) CameraPosition.FRONT else CameraPosition.BACK)
        val track = lp.createVideoTrack("", options, processor)
        camTrack = track
        var published = false
        try {
            track.startCapture()
            beauty = processor
            published = lp.publishVideoTrack(track, VideoTrackPublishOptions(null, lp.videoTrackPublishDefaults, Track.Source.CAMERA))
        } finally {
            // 没发布成（断网，或者正好挂断）：不关掉的话它一直开着
            if (!published) {
                camTrack = null
                discard(track)
            }
        }
        return published
    }

    /** 手机处理不过来（在摄像头的线程上调）：关掉，以后也不自动开（用户可以再手动打开） */
    private fun beautyTooSlow() {
        beauty?.enabled = false
        scope?.launch {
            appContext?.let { saveBeautyPref(it, false) }
            _ui.value = _ui.value.copy(beautyOn = false, beautySlow = true)
        }
    }

    private fun beautyPref(context: Context): Boolean =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(BEAUTY, false)

    private fun saveBeautyPref(context: Context, on: Boolean) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putBoolean(BEAUTY, on).apply()
    }

    private const val PREFS = "chat_calls"
    private const val BEAUTY = "beauty"
    /** 重新连上以后多久再核对麦克风：LiveKit 自己接回来一般一两秒 */
    private const val RECHECK_MS = 10_000L

    /** 前置摄像头（自己的画面镜像显示） */
    @JvmStatic
    fun frontCamera(): Boolean = front

    /** 换声音出口：耳机 / 扬声器 / 听筒 */
    @JvmStatic
    fun toggleSpeaker() {
        speaker?.toggle()
    }

    /** 连不上时点「重试」：入场券还没过期就用它再连，过期了让网页重新 join */
    @JvmStatic
    fun retry() {
        val info = _ui.value.info ?: return
        if (CallLayout.tokenExpired(info.token, System.currentTimeMillis())) {
            setState(State.CONNECTING)
            listener?.onNeedToken(info.callId)
        } else {
            reconnect()
        }
    }

    /** 网页重新 join 拿到了新入场券 */
    @JvmStatic
    fun newToken(callId: String, url: String, token: String) {
        val info = _ui.value.info ?: return
        if (info.callId != callId) return
        _ui.value = _ui.value.copy(info = info.copy(url = url, token = token))
        reconnect()
    }

    private fun reconnect() {
        val info = _ui.value.info ?: return
        val r = room ?: return
        scope?.launch {
            // disconnect 会卡住调它的线程，等事件交给我们（在主线程上收）才回来，所以放到后台线程（见 releaseRoom）
            withContext(Dispatchers.IO) {
                try {
                    r.disconnect()
                } catch (e: Exception) {
                    // 本来就断了
                }
            }
            connect(info.url, info.token)
        }
    }

    /** 网页查好了人（名字、头像、部门）、会话名 */
    @JvmStatic
    fun updatePeople(callId: String, known: Map<String, PersonInfo>, title: String?) {
        val info = _ui.value.info ?: return
        if (info.callId != callId) return
        people = people + known
        if (!title.isNullOrEmpty() && title != info.title) _ui.value = _ui.value.copy(info = info.copy(title = title))
        refresh()
    }

    /** 自己点了挂断 */
    @JvmStatic
    fun hangUp() {
        val callId = _ui.value.info?.callId ?: return
        // 先告诉网页（网页告诉服务器，对方那边也结束），再收界面、断开
        listener?.onHangUp(callId)
        stopRoom()
    }

    /** 网页说这个通话没了（对方都走了、在别的设备上接了、网页这边挂了）：断开，关界面 */
    @JvmStatic
    fun end(callId: String?) {
        val current = _ui.value.info?.callId ?: return
        if (callId != null && callId != current) return
        stopRoom()
    }

    private fun stopRoom() {
        val context = appContext
        connectJob?.cancel()
        connectJob = null
        val old = room
        val opening = listOfNotNull(micJob, camJob, closeJob)
        room = null
        beauty = null
        micTrack = null
        camTrack = null
        speaker?.stop()
        speaker = null
        scope?.cancel()
        scope = null
        people = emptyMap()
        lastIds = emptyList()
        _ui.value = Ui()
        if (context != null) {
            OngoingCallService.stop(context)
            // 通话界面（如果开着）看到 info 变成空会自己关
            context.sendBroadcast(Intent(ACTION_ENDED).setPackage(context.packageName))
        }
        old?.let { releaseRoom(it, opening) }
    }

    /**
     * 断开、释放房间放在后台线程：LiveKit 的 disconnect 里用 runBlocking 等「已断开」这些事件交出去，
     * 事件没有缓冲，要等收事件的人（我们在主线程上收）拿走。在主线程上调就是主线程等自己：整个 App 卡死，挂断按不动。
     * 麦克风、摄像头正开到一半、正在关就挂断的，先等它们关好（[discard]）再释放：释放完摄像头才开起来，App 会崩
     */
    private fun releaseRoom(r: Room, opening: List<Job>) {
        Thread({
            try {
                r.disconnect()
                runBlocking { withTimeoutOrNull(5_000) { opening.joinAll() } }
                r.release()
            } catch (e: Exception) {
                Log.w(TAG, "release failed: ${e.javaClass.simpleName}")
            }
        }, "call-release").start()
    }

    const val ACTION_ENDED = "app.chat.mobile.NATIVE_CALL_ENDED"

    /** 画面用：给一个视频控件接上房间（每个控件只要一次） */
    @JvmStatic
    fun initRenderer(renderer: TextureViewRenderer): Boolean {
        val r = room ?: return false
        r.initVideoRenderer(renderer)
        return true
    }

    private fun setState(state: State) {
        if (_ui.value.state != state) _ui.value = _ui.value.copy(state = state)
    }

    /** 从房间里重新读一遍有谁、谁在说话、谁开着摄像头 */
    private fun refresh() {
        val r = room ?: return
        val info = _ui.value.info ?: return
        val list = mutableListOf<Person>()
        list.add(person(r.localParticipant, true))
        r.remoteParticipants.values.sortedBy { it.identity?.value ?: "" }.forEach { list.add(person(it, false)) }
        val ids = list.map { it.userId }
        if (ids != lastIds) {
            lastIds = ids
            listener?.onParticipants(info.callId, ids)
        }
        val others = r.remoteParticipants.values
        val away = peerWatch.away(
            here = others.isNotEmpty(),
            lost = others.isNotEmpty() && others.all { it.connectionQuality == io.livekit.android.room.participant.ConnectionQuality.LOST },
            connected = _ui.value.state == State.CONNECTED,
            now = SystemClock.elapsedRealtime(),
        )
        _ui.value = _ui.value.copy(people = list, peerSeen = peerWatch.seen, peerAway = away)
    }

    /** 他的麦克风开没开。重开过的会留下一条没声音的旧的，一直算「开着」（见 [publishMic]）：以最新的那条为准 */
    private fun micOn(p: Participant) = p.trackPublications.values.lastOrNull { it.source == Track.Source.MICROPHONE }?.muted == false

    private fun person(p: Participant, local: Boolean): Person {
        val id = p.identity?.value ?: ""
        val known = people[id]
        val video = p.getTrackPublication(Track.Source.CAMERA)?.takeIf { !it.muted }?.track as? VideoTrack
        val screen = p.getTrackPublication(Track.Source.SCREEN_SHARE)?.takeIf { !it.muted }?.track as? VideoTrack
        return Person(
            userId = id,
            name = known?.name ?: p.name ?: "",
            isLocal = local,
            speaking = p.isSpeaking,
            micOn = micOn(p),
            video = video,
            screen = screen,
            avatarUrl = known?.avatarUrl,
            dept = known?.dept,
        )
    }
}
