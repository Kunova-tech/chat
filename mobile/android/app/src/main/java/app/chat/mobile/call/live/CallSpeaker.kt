package app.chat.mobile.call.live

import android.content.Context
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Log
import com.twilio.audioswitch.AudioDevice
import io.livekit.android.audio.AudioSwitchHandler

/**
 * 通话的声音走耳机、扬声器还是听筒。LiveKit 自带的切换（AudioSwitchHandler）管通话模式和声音焦点，这里补它的两个缺：
 * 不认识报成「USB 设备」的耳机（会走扬声器）；自己选过一次以后，插上耳机也不会换过去。
 * 所有方法都在主线程上调。
 */
class CallSpeaker(context: Context, private val video: Boolean, private val changed: (CallOutput) -> Unit) {

    private val audio = context.getSystemService(AudioManager::class.java)
    private val main = Handler(Looper.getMainLooper())
    private var available: Set<CallOutput> = emptySet()
    /** 自己点按钮选的；插上新的耳机就不算了 */
    private var chosen: CallOutput? = null
    private var asked: AudioDevice? = null
    private var stopped = false

    var output: CallOutput = if (video) CallOutput.SPEAKER else CallOutput.EARPIECE
        private set

    /** 交给 LiveKit 用 */
    val handler: AudioSwitchHandler = AudioSwitchHandler(context.applicationContext).apply {
        val headsets = listOf(AudioDevice.BluetoothHeadset::class.java, AudioDevice.WiredHeadset::class.java)
        preferredDeviceList = headsets +
            if (video) listOf(AudioDevice.Speakerphone::class.java, AudioDevice.Earpiece::class.java)
            else listOf(AudioDevice.Earpiece::class.java, AudioDevice.Speakerphone::class.java)
        // 每次它切完都会叫一声（不在主线程上）
        registerAudioDeviceChangeListener { _, _ -> main.post { apply() } }
    }

    private val plugged = object : AudioDeviceCallback() {
        override fun onAudioDevicesAdded(added: Array<out AudioDeviceInfo>?) = apply()
        override fun onAudioDevicesRemoved(removed: Array<out AudioDeviceInfo>?) = apply()
    }

    init {
        audio?.registerAudioDeviceCallback(plugged, main)
    }

    /** 点了按钮 */
    fun toggle() {
        chosen = CallOutput.next(available, output)
        apply()
    }

    fun stop() {
        stopped = true
        audio?.unregisterAudioDeviceCallback(plugged)
    }

    private fun apply() {
        // LiveKit 还没开始管声音（没连上）：先不动，连上时它会叫
        val library = handler.availableAudioDevices
        if (stopped || library.isEmpty()) return
        val devices = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) audio?.availableCommunicationDevices.orEmpty() else emptyList()
        val now = devices.mapNotNull { CallOutput.of(it.type) }.toSet().ifEmpty { library.map(::outputOf).toSet() }
        if (CallOutput.HEADSET in now && CallOutput.HEADSET !in available) chosen = null
        available = now
        val target = CallOutput.pick(now, chosen, video)
        if (target != output) {
            output = target
            changed(target)
        }

        // 它认识的设备让它切（同一个只叫一次，免得它一直回叫）
        val known = library.firstOrNull { outputOf(it) == target }
        if (known != null && known != handler.selectedAudioDevice && known != asked) {
            asked = known
            handler.selectDevice(known)
            return // 切完会再叫一次 apply
        }
        asked = known
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && known == null) {
            // 它不认识的：直接告诉系统
            val device = devices.filter { CallOutput.of(it.type) == target }.minByOrNull { CallOutput.rank(it.type) } ?: return
            use(device)
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            // 从它不认识的耳机换回来时，它以为自己没变过，不会再切：核对一下系统现在用的
            val current = audio?.communicationDevice
            if (current != null && CallOutput.of(current.type) == target) return
            val device = devices.filter { CallOutput.of(it.type) == target }.minByOrNull { CallOutput.rank(it.type) } ?: return
            use(device)
        }
    }

    @androidx.annotation.RequiresApi(Build.VERSION_CODES.S)
    private fun use(device: AudioDeviceInfo) {
        if (audio?.communicationDevice?.id == device.id) return
        try {
            if (audio?.setCommunicationDevice(device) != true) Log.w("ChatNativeCall", "audio device refused: type ${device.type}")
        } catch (e: IllegalArgumentException) {
            Log.w("ChatNativeCall", "audio device gone: type ${device.type}") // 刚好拔掉了
        }
    }

    private fun outputOf(device: AudioDevice): CallOutput = when (device) {
        is AudioDevice.BluetoothHeadset, is AudioDevice.WiredHeadset -> CallOutput.HEADSET
        is AudioDevice.Speakerphone -> CallOutput.SPEAKER
        is AudioDevice.Earpiece -> CallOutput.EARPIECE
    }
}
