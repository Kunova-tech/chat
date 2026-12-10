/**
 * 浏览器录的 webm 里没有时长：duration 是 Infinity，进度条拖不了、也不显示总长。
 * 先跳到很远的地方，浏览器读到结尾就知道时长了，再跳回开头（0.1 秒，留着第一帧当封面）。在 loadedmetadata 里调。
 * 有的浏览器跳过去以后只发 seeked、不发 timeupdate：两个都听，先到的那个跳回来，不然画面停在结尾后面（黑的）
 */
export function fixInfiniteDuration(video: HTMLVideoElement) {
  if (video.duration !== Infinity) return
  const back = () => {
    video.removeEventListener('timeupdate', back)
    video.removeEventListener('seeked', back)
    video.currentTime = 0.1
  }
  video.addEventListener('timeupdate', back)
  video.addEventListener('seeked', back)
  video.currentTime = 1e101
}
