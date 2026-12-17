import { useEffect, useState } from 'react'

/**
 * 这张图下载完了没有：先在后台下载，下载完（在浏览器缓存里的一下子就好）变成 true。
 * 看大图时用：没下载完先垫缩略图，下载完再换上，不黑屏。src 是 null 时不下载
 */
export function useImageLoaded(src: string | null): boolean {
  const [loaded, setLoaded] = useState<string | null>(null)
  useEffect(() => {
    if (!src) return
    const img = new Image()
    img.onload = () => setLoaded(src)
    img.src = src
    return () => {
      img.onload = null
    }
  }, [src])
  return !!src && loaded === src
}
