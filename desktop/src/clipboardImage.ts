// 剪贴板里是不是刚截的图：只有图片、没有文字才给网页（网页在输入框上方问「刚截的图，要发吗？」）。
// 剪贴板里的字永远不给：网页在外壳里没有读剪贴板的权限（links.ts），这里也不绕过去。不依赖 Electron（只用它的类型），方便单元测试
import { isPngBytes } from './snip'

/** clipboard.read() 给的一项里用到的部分 */
export type ClipboardEntry = Pick<Electron.ClipboardItem, 'types' | 'getType'>

/** 带着这两种的是从 Word、Excel、网页复制的，不是截图。别的（比如有的截图工具顺便放的文件位置）不挡 */
const WORDS = ['text/plain', 'text/html']

/**
 * 剪贴板里那张图的 PNG。没有图片、带着文字或网页格式、超过 maxBytes、读出来不是 PNG 都是 null。
 * 带文字的只看有哪几种格式，不去读内容
 */
export async function clipboardShot(entries: readonly ClipboardEntry[], maxBytes: number): Promise<Uint8Array | null> {
  if (entries.some((entry) => WORDS.some((type) => entry.types.includes(type)))) return null
  const entry = entries.find((e) => e.types.includes('image/png'))
  if (!entry) return null
  const blob = await entry.getType('image/png')
  if (blob.size > maxBytes) return null
  const png = new Uint8Array(await blob.arrayBuffer())
  return isPngBytes(png) ? png : null
}
