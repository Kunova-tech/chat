import { useTranslation } from 'react-i18next'
import { useFileCenter } from '../api/fileCenter'
import { fileUrl, thumbnailUrl } from '../api/files'
import { fileTime } from './fileKind'
import { useFileOpener } from './opening'
import { FileArt } from './parts'
import { useWhere } from './useWhere'

/**
 * 「文件」首页上面一排「最近收到」：同事最近发给我的几个文件，一个一张卡片。
 * 图片显示缩略图，视频显示第一帧，别的文件显示大的类型图标（PDF 第一页的预览以后再做）。没有收到过文件时整段不出现
 */
export function RecentFiles({ count }: { count: number }) {
  const { t, i18n } = useTranslation()
  const recent = useFileCenter({ scope: 'received' }, count)
  const files = recent.data?.pages[0]?.files ?? []
  const where = useWhere()
  const { opener, viewer } = useFileOpener(files)
  if (files.length === 0) return null
  return (
    <section className="files-recent" aria-labelledby="files-recent-title">
      <div className="files-recent-head">
        <h2 id="files-recent-title" className="files-heading">{t('files.recent')}</h2>
        <p className="files-recent-lead">{t('files.recentLead')}</p>
      </div>
      <ul className="files-cards">
        {files.map((f) => (
          <li key={f.id} className="files-card">
            {/* 点预览也能打开（手机上卡片窄，没有「打开」按钮） */}
            {opener(
              f,
              'files-card-preview',
              t('files.open', { name: f.fileName }),
              <FileArt file={f} content={fileUrl(f.id)} download={fileUrl(f.id, true)} thumb={thumbnailUrl(f.id)} cover />,
            )}
            <span className="files-card-body">
              <span className="files-card-name name-clip" title={f.fileName}>{f.fileName}</span>
              <span className="files-card-meta name-clip">
                {f.senderName ?? t('chat.formerMember')} · {where(f.conversationId)?.label ?? t('files.someChat')}
              </span>
              <span className="files-card-foot">
                <span className="files-card-time">{fileTime(f.createdAt, i18n.language, t)}</span>
                {opener(f, 'files-card-open', t('files.open', { name: f.fileName }), t('files.openShort'))}
              </span>
            </span>
          </li>
        ))}
      </ul>
      {viewer}
    </section>
  )
}
