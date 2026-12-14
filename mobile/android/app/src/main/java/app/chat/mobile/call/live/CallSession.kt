package app.chat.mobile.call.live

import android.content.Context
import android.content.Intent
import android.os.SystemClock
import android.util.Log
import app.chat.mobile.call.OngoingCallService
import com.twilio.audioswitch.AudioDevice
import io.livekit.android.AudioOptions
import io.livekit.android.LiveKit
import io.livekit.android.LiveKitOverrides
import io.livekit.android.RoomOptions
import io.livekit.android.audio.AudioSwitchHandler
import io.livekit.android.events.RoomEvent
import io.livekit.android.renderer.TextureViewRenderer
import io.livekit.android.room.Room
import io.livekit.android.room.participant.Participant
import io.livekit.android.room.participant.VideoTrackPublishOptions
import io.livekit.android.room.track.CameraPosition
import io.livekit.android.room.track.LocalVideoTrack
import io.livekit.android.room.track.Track
import io.livekit.android.room.track.VideoTrack
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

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
        val speakerOn: Boolean = false,
        /** 第一次连上的时间（SystemClock.elapsedRealtime），没连上过是 0 */
        val connectedAt: Long = 0,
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
    private var audio: AudioSwitchHandler? = null
    private var appContext: Context? = null
    private var people: Map<String, PersonInfo> = emptyMap()
    private var lastIds: List<String> = emptyList()
    private var micAllowed = false
    private var camAllowed = false
    /** 摄像头想开（视频通话一开始开；没权限时等权限） */
    private var camWanted = false
    private var micWanted = true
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
        appContext = context.applicationContext
        people = known
        lastIds = emptyList()
        micWanted = true
        camWanted = info.video
        front = true
        _ui.value = Ui(info = info, camOn = false, speakerOn = info.video, beautyOn = beautyPref(context))
        // 通知栏常驻「通话中」（点了回到原生通话界面），切后台、锁屏时声音和摄像头不断
        OngoingCallService.start(context, info.video, true)
        scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
        val handler = AudioSwitchHandler(context.applicationContext).apply {
            // 和打电话一样：语音走听筒，视频走扬声器；插了耳机、连了蓝牙就走它们
            preferredDeviceList = preferred(info.video)
        }
        audio = handler
        room = LiveKit.create(
            context.applicationContext,
            RoomOptions(adaptiveStream = true, dynacast = true),
            LiveKitOverrides(audioOptions = AudioOptions(audioHandler = handler)),
        )
        listen()
        connect(info.url, info.token)
    }

    private fun preferred(speaker: Boolean): List<Class<out AudioDevice>> =
        if (speaker) {
            listOf(AudioDevice.BluetoothHeadset::class.java, AudioDevice.WiredHeadset::class.java, AudioDevice.Speakerphone::class.java, AudioDevice.Earpiece::class.java)
        } else {
            listOf(AudioDevice.BluetoothHeadset::class.java, AudioDevice.WiredHeadset::class.java, AudioDevice.Earpiece::class.java, AudioDevice.Speakerphone::class.java)
        }

    private fun listen() {
        val r = room ?: return
        scope?.launch {
            r.events.events.collect { event ->
                when (event) {
                    is RoomEvent.Reconnecting -> setState(State.RECONNECTING)
                    is RoomEvent.Reconnected -> setState(State.CONNECTED)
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
                applyMedia()
                refresh()
            } catch (e: Exception) {
                Log.w(TAG, "connect failed: ${e.javaClass.simpleName}")
                setState(State.FAILED)
            }
        }
    }

    /** 通话界面要到（或者没要到）麦克风、摄像头权限 */
    @JvmStatic
    fun permissions(mic: Boolean, cam: Boolean) {
        micAllowed = mic
        camAllowed = cam
        _ui.value = _ui.value.copy(micDenied = !mic, camDenied = camWanted && !cam)
        applyMedia()
    }

    /** 按想要的和有的权限开关麦克风、摄像头（连上以后才开得了） */
    private fun applyMedia() {
        val r = room ?: return
        if (_ui.value.state != State.CONNECTED) return
        scope?.launch {
            try {
                r.localParticipant.setMicrophoneEnabled(micWanted && micAllowed)
            } catch (e: Exception) {
                Log.w(TAG, "mic failed: ${e.javaClass.simpleName}")
            }
            try {
                val lp = r.localParticipant
                if (camWanted && camAllowed && lp.getTrackPublication(Track.Source.CAMERA) == null) publishCamera(lp)
                else lp.setCameraEnabled(camWanted && camAllowed)
            } catch (e: Exception) {
                Log.w(TAG, "camera failed: ${e.javaClass.simpleName}")
            }
            _ui.value = _ui.value.copy(micOn = micWanted && micAllowed, camOn = camWanted && camAllowed)
            refresh()
        }
    }

    @JvmStatic
    fun toggleMic() {
        micWanted = !micWanted
        _ui.value = _ui.value.copy(micOn = micWanted && micAllowed)
        applyMedia()
    }

    /** 开关摄像头。没有摄像头权限时返回 false，由界面去要 */
    @JvmStatic
    fun toggleCam(): Boolean {
        if (!camWanted && !camAllowed) {
            camWanted = true
            return false
        }
        camWanted = !camWanted
        _ui.value = _ui.value.copy(camOn = camWanted && camAllowed)
        applyMedia()
        return true
    }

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
     * 第一次开摄像头：和 setCameraEnabled 一样建摄像头、开始拍、发布成「摄像头」，只是带上美颜处理器（美颜关着时原样交出去）。
     * 之后关了再开、换前后摄像头还是 setCameraEnabled / switchCamera。
     * 不用 restartTrack 装：它会换掉已经发布的轨道，LiveKit 的统计还在读旧的，App 会崩
     */
    private suspend fun publishCamera(lp: io.livekit.android.room.participant.LocalParticipant) {
        val processor = BeautyProcessor { beautyTooSlow() }.also { it.enabled = _ui.value.beautyOn }
        val options = lp.videoTrackCaptureDefaults.copy(position = if (front) CameraPosition.FRONT else CameraPosition.BACK)
        val track = lp.createVideoTrack("", options, processor)
        track.startCapture()
        beauty = processor
        lp.publishVideoTrack(track, VideoTrackPublishOptions(null, lp.videoTrackPublishDefaults, Track.Source.CAMERA))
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

    /** 前置摄像头（自己的画面镜像显示） */
    @JvmStatic
    fun frontCamera(): Boolean = front

    /** 听筒 / 扬声器 */
    @JvmStatic
    fun toggleSpeaker() {
        val handler = audio ?: return
        val on = !_ui.value.speakerOn
        handler.preferredDeviceList = preferred(on)
        val wanted = handler.availableAudioDevices.firstOrNull {
            if (on) it is AudioDevice.Speakerphone else it is AudioDevice.Earpiece
        }
        if (wanted != null) handler.selectDevice(wanted)
        _ui.value = _ui.value.copy(speakerOn = on)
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
        room = null
        beauty = null
        audio = null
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
        old?.let { releaseRoom(it) }
    }

    /**
     * 断开、释放房间放在后台线程：LiveKit 的 disconnect 里用 runBlocking 等「已断开」这些事件交出去，
     * 事件没有缓冲，要等收事件的人（我们在主线程上收）拿走。在主线程上调就是主线程等自己：整个 App 卡死，挂断按不动
     */
    private fun releaseRoom(r: Room) {
        Thread({
            try {
                r.disconnect()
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
        _ui.value = _ui.value.copy(people = list)
    }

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
            micOn = p.isMicrophoneEnabled,
            video = video,
            screen = screen,
            avatarUrl = known?.avatarUrl,
            dept = known?.dept,
        )
    }
}
