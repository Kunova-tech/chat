/**
 * 手机上看视频：画面比例和屏幕接近时铺满（像 WhatsApp，没有黑边，多出来的一点边裁掉），差得远时保持完整。
 * 只在手机竖着拿时铺满（竖拍的竖着看：裁掉左右一点）；横拍的竖着看（只剩中间三分之一）、方的：不铺满，上下留黑边。
 * 手机横过来（屏幕比 16:9 还宽）一律完整（像 YouTube，左右留窄黑边）：铺满会裁掉上下，字幕就没了。
 * 用户双击可以自己换（见 ViewerVideo）
 */
export const FILL_MIN_VISIBLE = 0.7

/** video、box 都是 宽 / 高；还不知道（0）时不铺满 */
export function shouldFill(video: number, box: number): boolean {
  if (!(video > 0) || !(box > 0) || box >= 1) return false
  // 铺满后看得到的部分占画面的比例：比例小的除以大的
  return Math.min(video, box) / Math.max(video, box) >= FILL_MIN_VISIBLE
}
