import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { fileUrl, thumbnailUrl } from '../api/files'
import { CloseIcon } from '../ui/icons'
import { COPIED_IMAGE_TTL, useCopiedImage, type CopiedImage } from './copiedImage'

/**
 * 手机上输入框上方的「粘贴图片」：刚在聊天里复制了图片才出来（安卓输入框长按不给粘贴图片，见 copiedImage.ts）。
 * 点一下把原图下下来交给 onPaste，像粘贴一样放进输入框；点 × 不要了。
 */
export function PasteCopiedImage({ onPaste }: { onPaste: (file: File) => void }) {
  const { t } = useTranslation()
  const image = useCopiedImage((s) => s.image)
  const clear = useCopiedImage((s) => s.clear)
  const [busy, setBusy] = useState(false)
  // 哪一张没粘贴成功（换了一张图就不算）
  const [failedOn, setFailedOn] = useState<CopiedImage | null>(null)

  // 到两分钟自己消失
  useEffect(() => {
    if (!image) return
    const left = image.at + COPIED_IMAGE_TTL - Date.now()
    if (left <= 0) return clear()
    const timer = window.setTimeout(clear, left)
    return () => window.clearTimeout(timer)
  }, [image, clear])

  if (!image) return null
  const failed = failedOn === image

  const paste = async () => {
    if (busy) return
    setBusy(true)
    setFailedOn(null)
    try {
      const res = await fetch(fileUrl(image.id), { credentials: 'same-origin' })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const blob = await res.blob()
      onPaste(new File([blob], image.fileName, { type: image.mimeType || blob.type }))
      clear()
    } catch {
      setFailedOn(image)
    } finally {
      setBusy(false)
    }
  }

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
        <img src={image.thumbnail ? thumbnailUrl(image.id) : fileUrl(image.id)} alt="" decoding="async" />
        <span>{failed ? t('chat.pasteImageFailed') : t('chat.pasteImage')}</span>
      </button>
      <button
        type="button"
        className="icon-button icon-button-small"
        aria-label={t('chat.pasteImageDismiss')}
        title={t('chat.pasteImageDismiss')}
        onMouseDown={(e) => e.preventDefault()}
        onClick={clear}
      >
        <CloseIcon />
      </button>
    </div>
  )
}
