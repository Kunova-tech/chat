import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { fileUrl, thumbnailUrl } from '../api/files'
import {
  clipboardStampHandled,
  hasNativeClipboard,
  markClipboardStampHandled,
  peekClipboardImage,
  readClipboardImage,
} from '../native/clipboardImage'
import { CloseIcon, GalleryIcon } from '../ui/icons'
import { COPIED_IMAGE_TTL, useCopiedImage, type CopiedImage } from './copiedImage'

type Problem = 'failed' | 'tooLarge' | 'none'

/**
 * 手机上输入框上方的「粘贴图片」（安卓输入框剪贴板里只有图片时长按不给粘贴，见 copiedImage.ts）：
 * - 刚在聊天里「复制图片」的那张（带缩略图）；
 * - 安卓 App（0.13.0 起）里别的 App 复制的图片：点输入框、回到 App 时问外壳剪贴板里有没有，点了才读（native/clipboardImage.ts）。
 * 点一下交给 onPaste，像粘贴一样放进输入框；点 × 不要了。
 */
export function PasteCopiedImage({ onPaste }: { onPaste: (file: File) => void }) {
  const { t } = useTranslation()
  const image = useCopiedImage((s) => s.image)
  const clear = useCopiedImage((s) => s.clear)
  const [busy, setBusy] = useState(false)
  // 哪一张出了问题（换了一张就不算）
  const [problem, setProblem] = useState<{ on: CopiedImage | number; what: Problem } | null>(null)
  // 系统剪贴板里那张图的时间戳（App 里才有）
  const [clipStamp, setClipStamp] = useState<number | null>(null)

  // 聊天里复制的：到两分钟自己消失
  useEffect(() => {
    if (!image) return
    const left = image.at + COPIED_IMAGE_TTL - Date.now()
    if (left <= 0) return clear()
    const timer = window.setTimeout(clear, left)
    return () => window.clearTimeout(timer)
  }, [image, clear])

  // App 里：一出来、点输入框、回到 App 时问一下剪贴板。安卓 10 起 App 拿到焦点之后才让看剪贴板，回到 App 时稍等一下再问
  useEffect(() => {
    if (!hasNativeClipboard()) return
    let alive = true
    const check = () => {
      void peekClipboardImage().then((stamp) => {
        if (alive) setClipStamp(stamp !== null && !clipboardStampHandled(stamp) ? stamp : null)
      })
    }
    let timer = window.setTimeout(check, 0)
    const later = () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(check, 300)
    }
    const onFocusIn = (e: FocusEvent) => {
      if (e.target instanceof HTMLElement && e.target.closest('.composer')) check()
    }
    const onVisible = () => {
      if (document.visibilityState === 'visible') later()
    }
    document.addEventListener('focusin', onFocusIn)
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', later)
    return () => {
      alive = false
      window.clearTimeout(timer)
      document.removeEventListener('focusin', onFocusIn)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', later)
    }
  }, [])

  /** 这一张用过、不要了：聊天里复制图片时系统剪贴板可能也是它，一起算处理过，不再冒出第二条 */
  const done = () => {
    if (clipStamp !== null) markClipboardStampHandled(clipStamp)
    setClipStamp(null)
    clear()
  }

  const target: CopiedImage | number | null = image ?? clipStamp
  if (target === null) return null
  const shownProblem = problem && problem.on === target ? problem.what : null

  const paste = async () => {
    if (busy) return
    setBusy(true)
    setProblem(null)
    try {
      if (typeof target === 'number') {
        const got = await readClipboardImage()
        if (typeof got === 'string') {
          setProblem({ on: target, what: got })
          return
        }
        onPaste(got)
      } else {
        const res = await fetch(fileUrl(target.id), { credentials: 'same-origin' })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const blob = await res.blob()
        onPaste(new File([blob], target.fileName, { type: target.mimeType || blob.type }))
      }
      done()
    } catch {
      setProblem({ on: target, what: 'failed' })
    } finally {
      setBusy(false)
    }
  }

  const label = shownProblem === 'failed' ? t('chat.pasteImageFailed')
    : shownProblem === 'tooLarge' ? t('chat.pasteImageTooLarge')
    : shownProblem === 'none' ? t('chat.pasteImageUnreadable')
    : typeof target === 'number' ? t('chat.pasteClipboardImage') : t('chat.pasteImage')

  return (
    <div className="paste-image-bar">
      <button
        type="button"
        className="paste-image-button"
        disabled={busy}
        // 不让输入框先失去焦点、键盘收起再弹出
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => void paste()}
      >
        {typeof target === 'number' ? (
          <span className="paste-image-icon" aria-hidden="true">
            <GalleryIcon width={22} height={22} />
          </span>
        ) : (
          <img src={target.thumbnail ? thumbnailUrl(target.id) : fileUrl(target.id)} alt="" decoding="async" />
        )}
        <span>{label}</span>
      </button>
      <button
        type="button"
        className="icon-button icon-button-small"
        aria-label={t('chat.pasteImageDismiss')}
        title={t('chat.pasteImageDismiss')}
        onMouseDown={(e) => e.preventDefault()}
        onClick={done}
      >
        <CloseIcon />
      </button>
    </div>
  )
}
