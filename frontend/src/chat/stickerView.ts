// 贴纸的小图（ADR-0032「小图」）：动图原样存着，一张常常 3–5 MB。面板、聊天里看的是服务器做好的小份 WebP（照样会动），
// 点开看大图才用原图。还没做好时服务器自己转到原图，这里不用管。

/** panel：面板的格子、包的图标、引用里的小图；chat：聊天里的一张 */
export function stickerView(url: string, size: 'panel' | 'chat'): string {
  return /^\/api\/stickers\/files\/[^/?]+$/.test(url) ? `${url}/${size}` : url
}

const fetched = new Set<string>()

/** 手指、鼠标按下贴纸时就去拿聊天里用的那份：松手发出去，聊天里马上看得到 */
export function warmSticker(url: string) {
  const src = stickerView(url, 'chat')
  if (fetched.has(src)) return
  fetched.add(src)
  new Image().src = src
}
