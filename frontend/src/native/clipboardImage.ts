// 安卓 App 里别的 App 复制的图片（0.13.0 起的外壳，原生 clip/ClipboardImage.java）。
// 安卓输入框剪贴板里只有图片时长按不给「粘贴」，输入框上方给一条「粘贴图片」：先只问有没有（不读内容，不弹系统的「已粘贴」），点了才读
import { native } from './bridge'
import { CHUNK, readInChunks } from './gallery'

/** 外壳有没有读剪贴板图片的接口 */
export function hasNativeClipboard(): boolean {
  return !!(native?.clipboardImage && native.takeClipboardImage && native.readClipboardFile)
}

/** 剪贴板里有图片就给它的时间戳（认「还是那一张」），没有、问不了给 null */
export async function peekClipboardImage(): Promise<number | null> {
  if (!native?.clipboardImage) return null
  try {
    const { image, stamp } = await native.clipboardImage()
    return image ? stamp : null
  } catch {
    return null
  }
}

/** 读剪贴板里的图片：读到了给 File；没有图片（或者复制的 App 不让读）给 'none'，太大给 'tooLarge' */
export async function readClipboardImage(): Promise<File | 'none' | 'tooLarge'> {
  if (!native?.takeClipboardImage || !native.readClipboardFile) return 'none'
  const read = native.readClipboardFile
  const got = await native.takeClipboardImage()
  if (!got.found) return got.tooLarge ? 'tooLarge' : 'none'
  const parts = await readInChunks((offset) => read({ id: got.id, offset, length: CHUNK }), got.size)
  return new File(parts as BlobPart[], got.name, { type: got.type })
}

// 粘贴过、点了 × 的那一张（按时间戳认）：不再给。存起来，刷新页面后也不再冒出来
const HANDLED_KEY = 'chat:clipboard-image-handled'

export function clipboardStampHandled(stamp: number): boolean {
  try {
    return localStorage.getItem(HANDLED_KEY) === String(stamp)
  } catch {
    return false
  }
}

export function markClipboardStampHandled(stamp: number) {
  try {
    localStorage.setItem(HANDLED_KEY, String(stamp))
  } catch {
    // 存不了（隐私模式）：这次会话里由调用方的状态挡着
  }
}
