// 来电铃声：一个循环播放的 Audio。浏览器没点过页面时会拦自动播放，那就安静地不响（来电窗口照常显示）
let audio: HTMLAudioElement | null = null

export function startRingtone() {
  if (audio || typeof Audio === 'undefined') return
  const player = new Audio('/sounds/ringtone.wav')
  player.loop = true
  audio = player
  try {
    void Promise.resolve(player.play()).catch(() => undefined)
  } catch {
    // 不支持播放：不响
  }
}

export function stopRingtone() {
  if (!audio) return
  audio.pause()
  audio = null
}
