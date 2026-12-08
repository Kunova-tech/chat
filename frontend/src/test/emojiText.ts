// 测试用：元素里人看到的文字。表情是图片（chat/EmojiImg.tsx），textContent 里没有，这里按图片的 alt 换回表情
export function seenText(el: Element | null): string {
  if (!el) return ''
  const copy = el.cloneNode(true) as Element
  for (const img of copy.querySelectorAll('img.emoji')) img.replaceWith(img.getAttribute('alt') ?? '')
  return (copy.textContent ?? '').replace(/\s+/g, ' ').trim()
}
