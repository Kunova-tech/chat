// 听一下麦克风是不是「一点声音都没有」：真的麦克风总有底噪（安静房间里也有 1e-2 左右），一直低于 1e-4（约 -80 dB）说明被系统清零了
// （vivo 等手机扩音时，系统的回声消除会把麦克风整个清零，对方什么都听不到）

/** 低于这个就算没声音（vivo 被清零时只剩 1e-6 往下衰减的余量） */
const DEAD = 1e-4

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** 听 ms 毫秒，一直没声音返回 true；听不了（没有 AudioContext、页面不让放声音）返回 false，当成正常 */
export async function isDeadSilent(track: MediaStreamTrack, ms = 1500): Promise<boolean> {
  if (typeof AudioContext === 'undefined') return false
  const ctx = new AudioContext()
  try {
    await ctx.resume().catch(() => undefined)
    if (ctx.state !== 'running') return false
    const analyser = ctx.createAnalyser()
    analyser.fftSize = 2048
    ctx.createMediaStreamSource(new MediaStream([track])).connect(analyser)
    const samples = new Float32Array(analyser.fftSize)
    const end = performance.now() + ms
    while (performance.now() < end) {
      await wait(100)
      analyser.getFloatTimeDomainData(samples)
      if (samples.some((v) => Math.abs(v) > DEAD)) return false
    }
    return true
  } catch {
    return false
  } finally {
    void ctx.close().catch(() => undefined)
  }
}
