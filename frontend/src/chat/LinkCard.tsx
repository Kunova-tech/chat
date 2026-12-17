import { useTranslation } from 'react-i18next'
import type { LinkPreview } from '../api/types'
import { CloseIcon, GlobeIcon } from '../ui/icons'
import { hostOf } from './links'

/**
 * 输入框上面的链接预览：小图、标题、域名，右边 × 点了这条就不带卡片发出去。
 * 还在问服务器时是灰色占位（preview 为 null、loading）
 */
export function ComposerLinkPreview({ preview, loading, onDismiss }: {
  preview: LinkPreview | null
  loading: boolean
  onDismiss: () => void
}) {
  const { t } = useTranslation()
  if (!preview && !loading) return null
  const image = preview?.image
  return (
    <div className={`composer-link${preview ? '' : ' is-loading'}`} aria-busy={!preview}>
      <span className="composer-link-image" aria-hidden="true">
        {image ? <img src={image.url} alt="" decoding="async" draggable={false} /> : preview && <GlobeIcon width={18} height={18} />}
      </span>
      {preview ? (
        <span className="composer-link-text">
          <span className="composer-link-title">{preview.title ?? preview.description}</span>
          <span className="composer-link-site name-clip">{hostOf(preview.url)}</span>
        </span>
      ) : (
        <span className="composer-link-text" aria-label={t('chat.linkPreviewLoading')}>
          <span className="composer-link-bar" />
          <span className="composer-link-bar is-short" />
        </span>
      )}
      <button
        type="button"
        className="icon-button icon-button-small"
        aria-label={t('chat.removeLinkPreview')}
        title={t('chat.removeLinkPreview')}
        onClick={onDismiss}
        disabled={!preview}
      >
        <CloseIcon />
      </button>
    </div>
  )
}

/** 横的大图（视频、新闻、商品）放在上面铺满；方的、小的（网站标志、头像）放在左边一小块 */
function isWideImage(image: { width: number; height: number }) {
  return image.width >= 400 && image.width >= image.height * 1.3
}

/**
 * 气泡里的链接卡片（设计稿「链接预览卡片」）：网站的图、域名、标题、两行简介。点了和点链接一样在新窗口打开。
 * 显示域名而不是网页自己写的网站名：看得出到底会打开哪里
 */
export function LinkCard({ preview }: { preview: LinkPreview }) {
  const { image } = preview
  const wide = !!image && isWideImage(image)
  const host = hostOf(preview.url)
  const site = (
    <span className="link-card-site">
      {!image && <GlobeIcon width={14} height={14} aria-hidden="true" />}
      <span className="name-clip">{host}</span>
    </span>
  )
  return (
    <a
      className={`link-card${wide ? ' is-wide' : image ? ' is-thumb' : ''}`}
      href={preview.url}
      target="_blank"
      rel="noopener noreferrer"
      // 点卡片不要同时触发气泡的点按（手机上会弹出操作）
      onClick={(e) => e.stopPropagation()}
    >
      {image && (
        <span className="link-card-image" style={wide ? { aspectRatio: `${image.width} / ${image.height}` } : undefined}>
          <img src={image.url} alt="" loading="lazy" decoding="async" draggable={false} />
        </span>
      )}
      <span className="link-card-text">
        {!(image && !wide) && site}
        {preview.title && <span className="link-card-title">{preview.title}</span>}
        {preview.description && <span className="link-card-desc">{preview.description}</span>}
        {image && !wide && site}
      </span>
    </a>
  )
}
