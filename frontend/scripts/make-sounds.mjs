// 生成提示音和来电铃声 public/sounds/*.wav：全是自己用正弦波合成的，没有用别人的音频。
// 名字和后端 Sounds.java、前端 notifications/sounds.ts 一样：message-<名字>.wav、call-<名字>.wav。
// 来电铃声循环播放，头尾都是静音，循环不爆音。
// 用法：node scripts/make-sounds.mjs（改了参数才需要重新生成，生成的文件提交进仓库）
import { readFileSync, writeFileSync } from 'node:fs'

const rate = 22050

/** 一段声音：seconds 秒长的空白，往里叠音 */
function track(seconds) {
  return new Float32Array(Math.round(rate * seconds))
}

/**
 * 叠一个音：从 start 秒开始，length 秒长。freq 可以是函数（随时间变的音高）。
 * envelope：'flat' 平的（两头短淡入淡出），'bell' 敲一下慢慢消失（像铃、木琴）
 */
function tone(out, { start, length, freq, volume = 0.4, envelope = 'bell', decay = 6, harmonics = [1] }) {
  const begin = Math.round(start * rate)
  const n = Math.round(length * rate)
  const fade = Math.round(0.006 * rate)
  let phase = 0
  for (let i = 0; i < n && begin + i < out.length; i++) {
    const t = i / rate
    const f = typeof freq === 'function' ? freq(t) : freq
    phase += (2 * Math.PI * f) / rate
    let v = 0
    harmonics.forEach((weight, k) => {
      v += weight * Math.sin(phase * (k + 1))
    })
    v /= harmonics.reduce((a, b) => a + b, 0)
    const edge = Math.min(1, i / fade, (n - i) / fade)
    const shape = envelope === 'bell' ? Math.exp(-decay * t) : 1
    out[begin + i] += v * edge * shape * volume
  }
}

function save(name, samples) {
  const pcm = new Int16Array(samples.length)
  samples.forEach((v, i) => {
    pcm[i] = Math.round(Math.max(-1, Math.min(1, v)) * 32767)
  })
  const data = Buffer.from(pcm.buffer)
  const header = Buffer.alloc(44)
  header.write('RIFF', 0)
  header.writeUInt32LE(36 + data.length, 4)
  header.write('WAVEfmt ', 8)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20) // PCM
  header.writeUInt16LE(1, 22) // 单声道
  header.writeUInt32LE(rate, 24)
  header.writeUInt32LE(rate * 2, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36)
  header.writeUInt32LE(data.length, 40)
  writeFileSync(new URL(`../public/sounds/${name}.wav`, import.meta.url), Buffer.concat([header, data]))
}

// ---- 消息提示音（放一次，不到一秒） ----

// 叮咚：高一点的「叮」接低一点的「咚」，像门铃
const chime = track(0.9)
tone(chime, { start: 0.01, length: 0.5, freq: 1046.5, volume: 0.35, decay: 7, harmonics: [1, 0.25] })
tone(chime, { start: 0.16, length: 0.7, freq: 784, volume: 0.35, decay: 6, harmonics: [1, 0.25] })
save('message-chime', chime)

// 水滴：很短的往上滑的音
const drop = track(0.35)
tone(drop, { start: 0.01, length: 0.3, freq: (t) => 500 + 1400 * Math.min(1, t / 0.07), volume: 0.45, decay: 18 })
save('message-drop', drop)

// 轻敲：两下短促的木琴声
const tap = track(0.4)
tone(tap, { start: 0.01, length: 0.15, freq: 1568, volume: 0.35, decay: 30, harmonics: [1, 0, 0.3] })
tone(tap, { start: 0.13, length: 0.2, freq: 2093, volume: 0.3, decay: 26, harmonics: [1, 0, 0.3] })
save('message-tap', tap)

// ---- 来电铃声（循环播放） ----

// 经典：440 Hz 加 480 Hz 的两声「嘟—嘟」，3 秒一圈（和以前的 ringtone.wav 一样）
const classic = track(3)
for (const start of [0.1, 0.6]) {
  tone(classic, { start, length: 0.4, freq: 440, volume: 0.225, envelope: 'flat' })
  tone(classic, { start, length: 0.4, freq: 480, volume: 0.225, envelope: 'flat' })
}
save('call-classic', classic)

// 柔和：慢慢往上的三个音（do mi sol）再回到 mi，3 秒一圈
const soft = track(3)
;[523.25, 659.25, 783.99, 659.25].forEach((freq, i) => {
  tone(soft, { start: 0.05 + i * 0.32, length: 1.1, freq, volume: 0.3, decay: 3.5, harmonics: [1, 0.15] })
})
save('call-soft', soft)

// 明快：两组快速的高音颤音，2 秒一圈
const bright = track(2)
for (const group of [0.05, 0.65]) {
  for (let i = 0; i < 6; i++) {
    tone(bright, {
      start: group + i * 0.07,
      length: 0.09,
      freq: i % 2 === 0 ? 1318.5 : 1568,
      volume: 0.28,
      decay: 12,
      harmonics: [1, 0.2],
    })
  }
}
save('call-bright', bright)

// ---- 界面音 ----

// 下拉刷新松手：很轻、很短的「啵」往上一挑（手机上 PullToRefresh 放，跟着手机的铃声和静音、消息提示音的开关）
const refresh = track(0.2)
tone(refresh, { start: 0.005, length: 0.16, freq: (t) => 620 + 520 * Math.min(1, t / 0.045), volume: 0.28, decay: 24, harmonics: [1, 0.15] })
save('ui-refresh', refresh)
// 安卓 App 自己放（跟着手机铃声、静音走），安装包里放一份一样的
writeFileSync(new URL('../../mobile/android/app/src/main/res/raw/ui_refresh.wav', import.meta.url), readFileSync(new URL('../public/sounds/ui-refresh.wav', import.meta.url)))

// 静音（0.1 秒）：页面第一次被点时用它「解锁」播放器，iPhone 上以后铃声、提示音才放得出来（notifications/audioUnlock.ts）
save('silence', track(0.1))
