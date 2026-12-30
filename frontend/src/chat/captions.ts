/**
 * 发图预览里每张图（和视频）各写各的说明，像 WhatsApp。
 * 说明不另外存：和输入框里的字是同一份，改一个字就写回输入框（关掉预览、刷新都不丢）。
 * 电脑上图夹在字中间，每张的说明就是它后面那段字；手机上字框里没有图的位置，几张的说明一行一行接着，靠 saved 记着哪行是谁的
 */
import { IMAGE_MARK, withoutMarks } from './inlineImages'

export type Captions = Record<string, string>

/** 输入框里的一个附件。inline：图的位置记在字里（电脑上的图片） */
export interface CaptionItem {
  key: string
  inline: boolean
}

/** 每张的说明合成输入框里的字 */
export function mergeCaptions(items: CaptionItem[], captions: Captions): string {
  const of = (i: CaptionItem) => withoutMarks(captions[i.key] ?? '')
  const lead = items.filter((i) => !i.inline).map(of).filter((s) => s !== '').join('\n')
  return lead + items.filter((i) => i.inline).map((i) => IMAGE_MARK + of(i)).join('')
}

/**
 * 输入框里的字拆成每张的说明。字还是预览里写的那样（saved 合起来就是它）就照 saved；
 * 在输入框里打的、改过的：图前面的字归第一张图，图后面的归那张图；字都在所有图下面的说的是整组，也归第一张（发出去是一条）；
 * 字里没有图的位置就整段归 home
 */
export function captionsOf(text: string, items: CaptionItem[], saved: Captions, home: string | undefined): Captions {
  if (mergeCaptions(items, saved) === text) return saved
  const inline = items.filter((i) => i.inline)
  const [lead, ...after] = text.split(IMAGE_MARK)
  if (inline.length === 0 || after.length === 0) {
    const words = withoutMarks(text).trim()
    return home && words ? { [home]: words } : {}
  }
  if ([lead, ...after.slice(0, -1)].every((s) => s.trim() === '')) {
    const words = after[after.length - 1].trim()
    return words ? { [inline[0].key]: words } : {}
  }
  const out: Captions = {}
  inline.forEach((item, i) => {
    const words = [i === 0 ? lead : '', after[i] ?? ''].map((s) => s.trim()).filter((s) => s !== '').join('\n')
    if (words) out[item.key] = words
  })
  return out
}

/**
 * 从预览里发：分成几条消息。都没写、或者只在第一张（first）写了：全部一条，说明在下面。
 * 别的张也写了：写了说明的各自一条，中间没写的连着几张合成一条
 */
export function splitByCaption(keys: string[], captions: Captions, first: string | undefined): { keys: string[]; text: string }[] {
  const of = (key: string) => (captions[key] ?? '').trim()
  if (keys.every((key) => key === first || of(key) === '')) return [{ keys, text: first ? of(first) : '' }]
  const out: { keys: string[]; text: string }[] = []
  for (const key of keys) {
    const last = out[out.length - 1]
    if (of(key) === '' && last && last.text === '') last.keys.push(key)
    else out.push({ keys: [key], text: of(key) })
  }
  return out
}
