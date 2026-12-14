/**
 * 通话画面和框的方向不一样（手机竖着拍的放进电脑上横的大框，或者反过来）：铺满会只剩中间一块、脸放得很大，
 * 这时完整显示整个画面、两边留空；方向一样时还是铺满。尺寸还不知道（没出画面）时按铺满
 */
export function wholeFrame(videoWidth: number, videoHeight: number, boxWidth: number, boxHeight: number): boolean {
  if (!videoWidth || !videoHeight || !boxWidth || !boxHeight) return false
  return videoWidth < videoHeight !== boxWidth < boxHeight
}
