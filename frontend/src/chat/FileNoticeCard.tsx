import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { FileNotice } from '../api/types'
import { FileBadgeIcon } from '../files/parts'
import { DriveItemPreview } from '../files/drive/DriveItemPreview'
import { OpenFile } from '../files/drive/OpenFile'
import type { PreviewPanel } from '../files/drive/DrivePreview'
import { ArrowUpRightIcon } from '../ui/icons'
import { time } from './messageFormat'
import '../styles/files.css'

/**
 * 频道里的文件更新提醒（系统消息 file_updated，ADR-0029）：「林晓 更新了 需求说明.docx · 第 4 版」，
 * 下面是这一版写的说明和时间；接着传了好几个文件、一小时内改了好几次的合成一条。点「打开」直接看
 */
export function FileNoticeCard({ id, notice, author, createdAt }: { id: string; notice: FileNotice; author: string; createdAt: string }) {
  const { t, i18n } = useTranslation()
  const [open, setOpen] = useState<{ panel: PreviewPanel } | null>(null)
  const at = time(createdAt, i18n.language)
  const file = { id: notice.itemId, name: notice.name, mimeType: notice.mimeType }
  const title = notice.added
    ? notice.files > 1
      ? t('chat.fileNotice.addedMany', { name: author, file: notice.name, count: notice.files })
      : t('chat.fileNotice.added', { name: author, file: notice.name })
    : t('chat.fileNotice.updated', { name: author, file: notice.name, n: notice.version })
  return (
    <div className="msg-system file-notice-row" id={`msg-${id}`}>
      <div className="file-notice">
        <FileBadgeIcon file={{ mimeType: notice.mimeType ?? '', fileName: notice.name }} />
        <div className="file-notice-text">
          <p className="file-notice-title name-clip">{title}</p>
          <p className="file-notice-meta">
            {notice.changes > 1
              ? t('chat.fileNotice.merged', { time: at, count: notice.changes })
              : [notice.note ? `「${notice.note}」` : notice.added ? t('drive.channelFiles') : null, at].filter(Boolean).join(' · ')}
            {!notice.added && (
              <>
                {' · '}
                <OpenFile item={file} panel="versions" className="file-notice-link" onOpen={() => setOpen({ panel: 'versions' })}>
                  {t('chat.fileNotice.history')}
                </OpenFile>
              </>
            )}
          </p>
        </div>
        <OpenFile item={file} className="btn btn-quiet btn-small file-notice-open" onOpen={() => setOpen({ panel: null })}>
          <ArrowUpRightIcon />
          {t('chat.fileNotice.open')}
        </OpenFile>
      </div>
      {open && <DriveItemPreview itemId={notice.itemId} panel={open.panel} onClose={() => setOpen(null)} />}
    </div>
  )
}
