import { useContext, type MouseEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { FileQuote } from '../api/types'
import { FileBadgeIcon } from '../files/parts'
import { FileIcon } from '../ui/icons'
import { useMessageStore } from './messageStore'
import { FileOpener, quotePlace } from './openFile'

/** 气泡里引用的文件位置：点了打开那个文件、跳到那一页（那一格）。文件撤回了就只写一句 */
export function FileQuoteCard({ quote }: { quote: FileQuote }) {
  const { t } = useTranslation()
  const opener = useContext(FileOpener)
  // 那条消息在本机刚被撤回、服务器还没重新给这条：也算没了
  const recalled = useMessageStore((s) => Object.values(s.byConversation).some((c) =>
    c.messages.some((m) => m.id === quote.messageId && m.deletedAt !== null)))
  const file = recalled ? null : quote.attachment
  const body = (
    <>
      {file ? <FileBadgeIcon file={file} /> : <FileIcon width={22} height={22} aria-hidden="true" />}
      <span className="quote-text">
        <span className="file-quote-name">{file ? file.fileName : t('openFile.recalled')}</span>
        {file && <span className="quote-body">{quotePlace(quote, t)}</span>}
      </span>
    </>
  )
  if (!file || !opener || !quote.messageId) return <span className="quote file-quote is-static">{body}</span>
  const jump = (e: MouseEvent) => {
    e.stopPropagation()
    opener.open(file, { messageId: quote.messageId!, seq: 0, senderId: quote.senderId ?? '', sentAt: quote.sentAt ?? '' },
      { version: quote.version, page: quote.page, sheet: quote.sheet, cell: quote.cell })
  }
  return (
    <button type="button" className="quote file-quote" title={t('openFile.jump')} onClick={jump}>
      {body}
    </button>
  )
}
