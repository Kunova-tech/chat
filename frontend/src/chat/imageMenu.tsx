import { useCallback, useEffect, useState, type MouseEvent, type SyntheticEvent } from 'react'
import { createPortal } from 'react-dom'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { fileUrl } from '../api/files'
import { startDownload } from '../lib/download'
import { canCopyImage, copyImageFrom } from '../snip/imageClipboard'
import { CopyIcon, DownloadIcon } from '../ui/icons'
import { ConvoMenu, type ConvoMenuItem } from './ConvoMenu'

/** 右键的是哪张图 */
export interface MenuPicture {
  /** 复制的是它：原图，不是屏幕上缩小的那份；还没发的图是本机的预览 */
  src: string
  /** 下载原图的地址；还没发的图没有，就不给「下载」 */
  download?: string
}

/** 聊天里发过的一张图：复制、下载的都是原图 */
export const filePicture = (id: string): MenuPicture => ({ src: fileUrl(id), download: fileUrl(id, true) })

/** 复制图片时说一句话的地方：正在复制、复制好了、没复制成。正在复制的一直留着，别的几秒后自己消失 */
export function useCopyPicture() {
  const { t } = useTranslation()
  const [note, setNote] = useState<string | null>(null)
  useEffect(() => {
    if (!note || note === t('chat.copyingImage')) return
    const timer = window.setTimeout(() => setNote(null), 3000)
    return () => window.clearTimeout(timer)
  }, [note, t])
  const copy = useCallback((src: string) => copyPicture(src, setNote, t), [t])
  return { note, copy }
}

/** 把 src 这张原图放进剪贴板（剪贴板只认 PNG，先下载、转好）。大图、网慢时要等几秒，先说「正在复制」，免得像点了没反应 */
export function copyPicture(src: string, say: (text: string) => void, t: TFunction) {
  if (!canCopyImage()) return say(t('chat.copyImageInsecure'))
  const slow = window.setTimeout(() => say(t('chat.copyingImage')), 250)
  void copyImageFrom(src).then((ok) => {
    window.clearTimeout(slow)
    say(t(ok ? 'chat.copiedImage' : 'chat.copyImageFailed'))
  })
}

interface OpenMenu {
  x: number
  y: number
  picture: MenuPicture
  /** 在哪个弹窗里点的：菜单要挂进去，不然被弹窗盖住 */
  host: HTMLElement | null
  /** 点之前焦点在哪 */
  back: Element | null
}

/**
 * 鼠标右键一张图：「复制图片」「下载」。看大图、网盘预览、「文件」页和会话文件里的小图共用。
 * 不能靠浏览器自己的菜单：它存下来的是屏幕上缩小过的那份，桌面版的外壳里也没有「下载」。
 * open 挂到 onContextMenu 上；menu 是菜单，note 是说的那句话（不想自己画就用 toast）
 */
export function useImageMenu() {
  const { t } = useTranslation()
  const [at, setAt] = useState<OpenMenu | null>(null)
  const { note, copy } = useCopyPicture()

  const open = (e: MouseEvent<HTMLElement>, picture: MenuPicture) => {
    e.preventDefault()
    setAt({ x: e.clientX, y: e.clientY, picture, host: e.currentTarget.closest('dialog'), back: document.activeElement })
  }
  const close = (restoreFocus: boolean) => {
    if (!at) return
    setAt(null)
    const { host, back } = at
    // 弹窗里：焦点要回到弹窗里，不然左右键翻不了图、Ctrl+C 也收不到，要先点一下画面才行
    if (host) {
      const target = back && host.contains(back) ? back as HTMLElement : host
      target.focus({ preventScroll: true })
      // 有的浏览器弹窗自己拿不到焦点：给里面第一个能点的按钮
      if (document.activeElement !== target) host.querySelector<HTMLElement>('button:not(:disabled)')?.focus({ preventScroll: true })
    } else if (restoreFocus) (back as HTMLElement | null)?.focus?.({ preventScroll: true })
  }

  const items = (picture: MenuPicture): ConvoMenuItem[] => {
    const { download } = picture
    return [
      { key: 'copy', label: t('chat.copyImage'), icon: <CopyIcon />, onSelect: () => copy(picture.src) },
      ...(download ? [{ key: 'download', label: t('chat.download'), icon: <DownloadIcon />, onSelect: () => startDownload(download) }] : []),
    ]
  }
  // 菜单画在别处（portal），React 的点击、右键还是会顺着组件树传到外面那个「打开图片」的按钮：在这里拦住
  const menu = at && (
    <span style={{ display: 'contents' }} onClick={stop} onContextMenu={stopMenu}>
      <ConvoMenu x={at.x} y={at.y} container={at.host ?? undefined} label={t('chat.viewerTools')} items={items(at.picture)} onClose={close} />
    </span>
  )
  const toast = note && createPortal(<span className="image-note" role="status">{note}</span>, document.querySelector('dialog[open]') ?? document.body)
  return { open, copy, menu, note, toast }
}

const stop = (e: SyntheticEvent) => e.stopPropagation()
const stopMenu = (e: MouseEvent) => {
  e.preventDefault()
  e.stopPropagation()
}
