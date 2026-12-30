/**
 * 图文穿插（像 Teams）：输入框里图片可以夹在文字中间，发出去还是一条消息。
 * 正文里每张图的位置用一个 U+FFFC（Unicode 的「这里是一个对象」占位符）记着，
 * 第 n 个占位符就是这条消息里第 n 张图片附件。没有字夹在中间时不写占位符，和以前的消息一样。
 */
export const IMAGE_MARK = '￼'
const MARKS = /￼/g

/** 能在输入框和消息里夹在字中间显示的图片：后端认得出来、一定当图片存的这几种 */
export function isInlineImage(type: string): boolean {
  return ['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(type.toLowerCase())
}

export function countMarks(text: string): number {
  let n = 0
  for (const ch of text) if (ch === IMAGE_MARK) n++
  return n
}

/** 去掉占位符：给预览、复制、搜索结果这些只要字的地方用。图片的位置换成 between（默认一个空格） */
export function plainText(body: string, between = ' '): string {
  if (!body.includes(IMAGE_MARK)) return body
  return body.replace(/[ \t]*￼[ \t]*/g, between).replace(/\n{3,}/g, '\n\n').trim()
}

/** 用户输入或粘贴的字里不能自己带占位符 */
export function withoutMarks(text: string): string {
  return text.replace(MARKS, '')
}

/** 占位符和图片张数对不上（比如拖进来的图加在了最后）：多的从后面去掉，少的补在最后；字里一张图都还没有时，图放在字前面（打字的地方在最下面） */
export function alignMarks(text: string, images: number): string {
  let have = countMarks(text)
  if (have === images) return text
  if (have === 0) return IMAGE_MARK.repeat(images) + text
  if (have < images) return text + IMAGE_MARK.repeat(images - have)
  let out = text
  while (have > images) {
    const at = out.lastIndexOf(IMAGE_MARK)
    out = out.slice(0, at) + out.slice(at + 1)
    have--
  }
  return out
}

/**
 * 发送前整理正文：图片前后的空行、空格去掉（图片本来就单独占一块）；只有图没有字时正文是空的。
 * 图都在前、字在最下面的不用记位置：没记位置的图本来就显示在字上面（字就是说明，像 WhatsApp，几张排成相册）
 */
export function bodyToSend(text: string): string {
  if (!text.includes(IMAGE_MARK)) return text.trim()
  const out = text.replace(/\s*￼\s*/g, IMAGE_MARK).trim()
  const words = out.replace(/^￼+/, '')
  return words.includes(IMAGE_MARK) ? (withoutMarks(words).trim() === '' ? '' : out) : words
}

/** 正文里在 caret 之前有几张图 */
export function marksBefore(text: string, caret: number): number {
  return countMarks(text.slice(0, caret))
}

/** 去掉第 index 个占位符 */
export function removeMark(text: string, index: number): string {
  let seen = -1
  for (let i = 0; i < text.length; i++) {
    if (text[i] !== IMAGE_MARK) continue
    seen++
    if (seen === index) return text.slice(0, i) + text.slice(i + 1)
  }
  return text
}
