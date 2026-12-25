import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { fileUrl, thumbnailUrl } from '../api/files'
import {
  clipboardStampHandled,
  hasNativeClipboard,
  markClipboardStampHandled,
  peekClipboardImage,
  readClipboardImage,
} from '../native/clipboardImage'
import { onComposerVisit } from '../native/onComposerVisit'
import { CloseIcon, GalleryIcon } from '../ui/icons'
import { COPIED_IMAGE_TTL, useCopiedImage, type CopiedImage } from './copiedImage'
import { shotStands, useShotSuggestion, type ShotSuggestion } from './shotSuggestion'

type Problem = 'failed' | 'tooLarge' | 'none' | 'denied'
/** 正在问的那一张：聊天里复制的、刚截的，或者系统剪贴板里那张的时间戳 */
type Target = CopiedImage | ShotSuggestion | number

/** 截图文件名里的时间只到秒，剪贴板的时间戳到毫秒：差这么多以内还算同一张 */
const SAME_SHOT_MS = 2000

interface Props {
  /** 手机布局。粘贴图片那两种只在手机布局里出，电脑上直接 Ctrl V */
  mobile: boolean
  /** 返回放进去没有（满 10 个文件、太大就没有，那时这一条留着） */
  onPaste: (file: File) => boolean
  onDismiss?: () => void
}

/**
 * 输入框上方的一条图片，点一下交给 onPaste，像粘贴一样放进输入框；点 × 不要了。一次只出一条，按这个先后：
 * - 刚在聊天里「复制图片」的那张（手机布局；安卓输入框剪贴板里只有图片时长按不给粘贴，见 copiedImage.ts）；
 * - 刚截的图「要发吗？」（电脑、手机都有，见 useShotSuggestions.ts）；
 * - 安卓 App（0.13.0 起）里别的 App 复制的图片：点输入框、回到 App 时问外壳剪贴板里有没有，点了才读（native/clipboardImage.ts）。
 */
export function PasteCopiedImage({ mobile, onPaste, onDismiss }: Props) {
  const { t } = useTranslation()
  const image = useCopiedImage((s) => s.image)
  const clear = useCopiedImage((s) => s.clear)
  const suggested = useShotSuggestion((s) => s.shot)
  const drop = useShotSuggestion((s) => s.drop)
  // 点了哪一张、正在等图；哪一张出了问题（换了一张就都不算）
  const [waiting, setWaiting] = useState<Target | null>(null)
  const [problem, setProblem] = useState<{ on: Target; what: Problem } | null>(null)
  const wanted = useRef<Target | null>(null)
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

  // App 里：一出来、点输入框、回到 App 时问一下剪贴板
  useEffect(() => {
    if (!mobile || !hasNativeClipboard()) return
    let alive = true
    const stop = onComposerVisit(() => {
      void peekClipboardImage().then((stamp) => {
        if (alive) setClipStamp(stamp !== null && !clipboardStampHandled(stamp) ? stamp : null)
      })
    })
    return () => {
      alive = false
      stop()
    }
  }, [mobile])

  // 拿图要等（浏览器在问让不让读、要下载）：拿到时交给最新的 onPaste，这期间打的字不会被盖掉；已经离开这个聊天就不放了
  const give = useRef<((file: File) => boolean) | null>(null)
  useEffect(() => {
    give.current = onPaste
    return () => {
      give.current = null
    }
  })

  const copied = mobile ? image : null
  const shot = copied ? null : suggested
  const stamp = mobile ? clipStamp : null
  const target: Target | null = copied ?? shot ?? stamp
  // 给读屏软件的：空的也一直在页面里，这一条冒出来、出了问题时里面有了字才会念
  if (target === null) return <span className="visually-hidden" role="status" />
  const busy = waiting === target
  const shownProblem = problem && problem.on === target ? problem.what : null

  /** 这一张用过、不要了：系统剪贴板里可能也是它，一起算处理过，不再冒出第二条。复制得比截图早的是另一张，留着接着问 */
  const done = () => {
    if (clipStamp !== null && !(shot && clipStamp < shot.at - SAME_SHOT_MS)) {
      markClipboardStampHandled(clipStamp)
      setClipStamp(null)
    }
    if (shot) drop()
    else clear()
  }

  const load = async (): Promise<File | Problem> => {
    if (shot) return shot.load()
    if (!copied) return readClipboardImage()
    const res = await fetch(fileUrl(copied.id), { credentials: 'same-origin' })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const blob = await res.blob()
    return new File([blob], copied.fileName, { type: copied.mimeType || blob.type })
  }

  const paste = async () => {
    if (busy) return
    wanted.current = target
    setWaiting(target)
    setProblem(null)
    // 等的时候点了 ×、自己贴了图、又截了一张：等到的这一张不要了
    const stillWanted = () => wanted.current === target && (!shot || shotStands(shot))
    try {
      const got = await load()
      if (!give.current || !stillWanted()) return
      if (typeof got === 'string') return setProblem({ on: target, what: got })
      if (give.current(got)) done()
    } catch {
      if (stillWanted()) setProblem({ on: target, what: 'failed' })
    } finally {
      if (wanted.current === target) setWaiting(null)
    }
  }

  const label = shownProblem === 'failed' ? t('chat.pasteImageFailed')
    : shownProblem === 'tooLarge' ? t('chat.pasteImageTooLarge')
    : shownProblem === 'denied' ? t('chat.pasteDenied')
    : shownProblem === 'none' ? t(shot ? 'chat.pasteNoImage' : 'chat.pasteImageUnreadable')
    : shot ? t('chat.pasteShot')
    : copied ? t('chat.pasteImage') : t('chat.pasteClipboardImage')
  const dismiss = t(shot ? 'chat.pasteShotDismiss' : 'chat.pasteImageDismiss')
  // 没有缩略图（还没读）的画一个图标
  const picture = shot ? shot.thumb : copied ? (copied.thumbnail ? thumbnailUrl(copied.id) : fileUrl(copied.id)) : null

  return (
    <>
      <span className="visually-hidden" role="status">{label}</span>
      <div className="paste-image-bar">
        <button
          type="button"
          className="paste-image-button"
          disabled={busy}
          // 不让输入框先失去焦点、键盘收起再弹出
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => void paste()}
        >
          {picture ? (
            <img src={picture} alt="" decoding="async" />
          ) : (
            <span className="paste-image-icon" aria-hidden="true">
              <GalleryIcon width={22} height={22} />
            </span>
          )}
          <span>{label}</span>
        </button>
        <button
          type="button"
          className="icon-button icon-button-small"
          aria-label={dismiss}
          title={dismiss}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            wanted.current = null
            setWaiting(null)
            done()
            onDismiss?.()
          }}
        >
          <CloseIcon />
        </button>
      </div>
    </>
  )
}
