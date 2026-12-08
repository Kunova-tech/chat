import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { StickerInfo } from '../api/types'
import { stickerSize } from './stickerImage'
import { StickerPackDialog } from './StickerPackDialog'
import { stickerLabel } from './stickerText'

/** 聊天里的一张贴纸：没有气泡、透明背景。点一下看大图和它所在的包（能添加到自己的贴纸） */
export function StickerMessage({ sticker, interactive = true }: { sticker: StickerInfo; interactive?: boolean }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const size = stickerSize(sticker)
  const label = stickerLabel(sticker, t)
  const image = <img className="msg-sticker-img" src={sticker.url} alt={label} width={size.width} height={size.height} draggable={false} />
  if (!interactive) return <span className="msg-sticker">{image}</span>
  return (
    <>
      <button
        type="button"
        className="msg-sticker"
        title={label}
        onClick={(e) => {
          // 不触发气泡的「点一下显示操作」
          e.stopPropagation()
          setOpen(true)
        }}
      >
        {image}
      </button>
      {open && <StickerPackDialog sticker={sticker} open onClose={() => setOpen(false)} />}
    </>
  )
}
