// 生成来电铃声 public/sounds/ringtone.wav：自己合成的两声「嘟—嘟」加一段安静，3 秒一圈，头尾都是静音所以循环不爆音。
// 用法：node scripts/make-ringtone.mjs（改了参数才需要重新生成，生成的文件提交进仓库）
import { writeFileSync } from 'node:fs'

const rate = 22050
const seconds = 3
const samples = new Int16Array(rate * seconds)

// 每一声：440 Hz 加 480 Hz（像电话的铃），0.4 秒，两头 30 毫秒淡入淡出
function beep(startSec) {
  const length = Math.floor(0.4 * rate)
  const fade = Math.floor(0.03 * rate)
  for (let i = 0; i < length; i++) {
    const t = i / rate
    const edge = Math.min(1, i / fade, (length - i) / fade)
    const v = (Math.sin(2 * Math.PI * 440 * t) + Math.sin(2 * Math.PI * 480 * t)) / 2
    samples[Math.floor(startSec * rate) + i] = Math.round(v * edge * 0.45 * 32767)
  }
}
beep(0.1)
beep(0.6)

const data = Buffer.from(samples.buffer)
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
writeFileSync(new URL('../public/sounds/ringtone.wav', import.meta.url), Buffer.concat([header, data]))
