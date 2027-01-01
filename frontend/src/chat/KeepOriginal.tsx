import { useTranslation } from 'react-i18next'
import { CheckIcon } from '../ui/icons'
import { hasCompressedCopy, setKeepOriginal, type AttachmentDraft } from './attachmentDrafts'

/**
 * 「原图」（样子照微信：小圆圈加两个字，勾上了一直保留，ADR-0045）：默认 7 天后只留压缩版。有视频时写「原片」。
 * 对这一次要发的图片、视频一起算；都是本来就小的图（服务器不做压缩版）时不出现。发图预览最下面一排和输入框上方各有一个，是同一个
 */
export function KeepOriginal({ drafts, conversationId }: { drafts: AttachmentDraft[]; conversationId: string }) {
  const { t } = useTranslation()
  const media = drafts.filter(hasCompressedCopy)
  if (media.length === 0) return null
  const on = media.some((d) => d.original)
  const photos = media.every((d) => d.type.startsWith('image/'))
  return (
    <button type="button" role="checkbox" aria-checked={on} className="keep-original" title={t('chat.originalHint')}
      // 光标留在说明框、输入框里：点完接着打字、按回车就发
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => setKeepOriginal(conversationId, !on)}>
      <span className="keep-original-dot" aria-hidden="true">{on && <CheckIcon />}</span>
      {t(photos ? 'chat.sendOriginalPhoto' : 'chat.sendOriginal')}
    </button>
  )
}
