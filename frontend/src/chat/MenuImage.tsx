import type { ImgHTMLAttributes } from 'react'
import { fromMouse } from '../lib/pointer'
import { useImageMenu, type MenuPicture } from './imageMenu'

/**
 * 一张图，鼠标右键能复制、下载原图（picture 是 null 的不是图片，不管）。列表里的小图、网盘预览用。
 * 手指长按不管，照旧是浏览器自己的
 */
export function MenuImage({ picture, ...img }: { picture: MenuPicture | null } & ImgHTMLAttributes<HTMLImageElement>) {
  const { open, menu, toast } = useImageMenu()
  return (
    <>
      <img alt="" {...img} onContextMenu={picture ? (e) => fromMouse(e) && open(e, picture) : undefined} />
      {menu}
      {toast}
    </>
  )
}
