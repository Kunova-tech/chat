package app.chat.mobile.call.live

import android.media.AudioDeviceInfo

/** 通话的声音从哪儿出。选哪个的规则放在这里（不碰系统，有单元测试），真的去切在 CallSpeaker */
enum class CallOutput {
    HEADSET, SPEAKER, EARPIECE;

    companion object {
        /** 系统报的设备类型 → 哪一种；不能用来通话的给 null。不同手机把 USB 耳机报成「USB 耳机」或者「USB 设备」，都算耳机 */
        @JvmStatic
        fun of(type: Int): CallOutput? = when (type) {
            AudioDeviceInfo.TYPE_BUILTIN_SPEAKER -> SPEAKER
            AudioDeviceInfo.TYPE_BUILTIN_EARPIECE -> EARPIECE
            else -> if (type in HEADSETS) HEADSET else null
        }

        /** 几个耳机都连着时用哪个：蓝牙先，再有线（数字越小越先） */
        @JvmStatic
        fun rank(type: Int): Int = HEADSETS.indexOf(type).let { if (it < 0) HEADSETS.size else it }

        /** 该用哪个：自己点过的先（还在的话），再耳机；都没有时视频走扬声器、语音走听筒 */
        @JvmStatic
        fun pick(available: Set<CallOutput>, chosen: CallOutput?, video: Boolean): CallOutput = when {
            chosen != null && chosen in available -> chosen
            HEADSET in available -> HEADSET
            video || EARPIECE !in available -> SPEAKER
            else -> EARPIECE
        }

        /** 点了按钮换到哪个：有耳机时在耳机和扬声器之间换，没有时在听筒和扬声器之间换 */
        @JvmStatic
        fun next(available: Set<CallOutput>, current: CallOutput): CallOutput = when {
            current != SPEAKER -> SPEAKER
            HEADSET in available -> HEADSET
            EARPIECE in available -> EARPIECE
            else -> SPEAKER
        }

        private val HEADSETS = listOf(
            AudioDeviceInfo.TYPE_BLE_HEADSET,
            AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
            AudioDeviceInfo.TYPE_HEARING_AID,
            AudioDeviceInfo.TYPE_WIRED_HEADSET,
            AudioDeviceInfo.TYPE_WIRED_HEADPHONES,
            AudioDeviceInfo.TYPE_USB_HEADSET,
            AudioDeviceInfo.TYPE_USB_DEVICE,
            AudioDeviceInfo.TYPE_LINE_ANALOG,
            AudioDeviceInfo.TYPE_BLE_SPEAKER,
        )
    }
}
