import { isIOS } from '../lib/ios'

// iPhone、iPad 上表情用系统自带的那套（用户定的，和 iPhone 上的 WhatsApp 一样），别的设备用我们的图片

let onIOS: boolean | undefined
let ruler: CanvasRenderingContext2D | null | undefined
let usual = 0
const known = new Map<string, boolean>()

/** 这个表情由系统来画。系统太旧、还没有的新表情不算，照旧用图片，不然是一个问号框或者拆成好几个 */
export function drawnBySystem(emoji: string): boolean {
  onIOS ??= isIOS()
  if (!onIOS) return false
  let has = known.get(emoji)
  if (has === undefined) known.set(emoji, (has = systemHas(emoji)))
  return has
}

/** 苹果的表情每个都一样宽：量出来和 😀 不一样宽的，就是系统没有的。量不了就当有 */
function systemHas(emoji: string): boolean {
  if (ruler === undefined) {
    ruler = document.createElement('canvas').getContext('2d')
    if (ruler) {
      ruler.font = '32px "Apple Color Emoji"'
      usual = ruler.measureText('😀').width
    }
  }
  if (!ruler || !usual) return true
  return Math.abs(ruler.measureText(emoji).width - usual) < 1
}

/** 测试用：换了设备重新认 */
export function forgetDevice() {
  onIOS = undefined
  ruler = undefined
  known.clear()
}
