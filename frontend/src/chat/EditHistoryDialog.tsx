import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiError } from '../api/client'
import { useEditHistory } from '../api/conversations'
import type { Message } from '../api/types'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import { ChevronLeftIcon, ChevronRightIcon } from '../ui/icons'
import { EmojiText } from './EmojiImg'
import { editedTime, fullTime } from './messageFormat'
import { plainText } from './inlineImages'

/**
 * 编辑记录：一页一版，第一页是现在的，往后翻越来越早，最后一页是原文。会话里的人都能看。
 * 左右按钮或键盘左右键翻；标题和按钮不动，长的一版在中间滚。
 * 点气泡下面的「编辑于 …」（手机上是长按面板顶部那行）打开。
 */
export function EditHistoryDialog({ message, open, onClose }: { message: Message; open: boolean; onClose: () => void }) {
  const { t, i18n } = useTranslation()
  const lang = i18n.language
  const history = useEditHistory(message, open)
  const versions = history.data?.versions ?? []
  const complete = history.data?.complete ?? true
  const last = versions.length - 1
  const [page, setPage] = useState(0)
  const shown = Math.max(0, Math.min(page, last))
  const recalled = history.error instanceof ApiError && history.error.code === 'message_deleted'

  // 下次打开从现在这一版看起
  function close() {
    setPage(0)
    onClose()
  }

  useEffect(() => {
    if (!open || last < 1) return
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
      if (e.key === 'ArrowLeft') setPage(Math.max(0, shown - 1))
      else if (e.key === 'ArrowRight') setPage(Math.min(last, shown + 1))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, last, shown])

  return (
    <Dialog
      open={open}
      title={t('chat.editHistoryTitle')}
      onClose={close}
      className="edit-history-dialog"
      actions={
        <>
          {last > 0 && (
            <div className="edit-history-pager dialog-action-start">
              {/* 到头了用 aria-disabled，不用 disabled：不然正按着的按钮一到头就丢了焦点 */}
              <button
                type="button"
                className="icon-button"
                aria-label={t('chat.editHistoryNewer')}
                title={t('chat.editHistoryNewer')}
                aria-disabled={shown === 0}
                onClick={() => setPage(Math.max(0, shown - 1))}
              >
                <ChevronLeftIcon />
              </button>
              <span className="edit-history-count" aria-live="polite">
                {shown + 1} / {versions.length}
              </span>
              <button
                type="button"
                className="icon-button"
                aria-label={t('chat.editHistoryOlder')}
                title={t('chat.editHistoryOlder')}
                aria-disabled={shown === last}
                onClick={() => setPage(Math.min(last, shown + 1))}
              >
                <ChevronRightIcon />
              </button>
            </div>
          )}
          <Button type="button" variant="quiet" onClick={close}>
            {t('common.close')}
          </Button>
        </>
      }
    >
      {history.isLoading && <p className="dialog-text muted">{t('common.loading')}</p>}
      {recalled ? (
        <p className="dialog-text">{t('chat.editHistoryDeleted')}</p>
      ) : history.error ? (
        <ErrorNotice error={history.error} />
      ) : null}
      {versions.length > 0 && (
        <div className="edit-history">
          {versions.map((v, i) => {
            const at = editedTime(v.writtenAt, lang)
            const original = complete && i === versions.length - 1
            const label = original
              ? t('chat.editHistoryOriginal', { time: at })
              : i === 0
                ? `${t('chat.editHistoryNow')} · ${t('chat.editedAt', { time: at })}`
                : t('chat.editedAt', { time: at })
            return (
              // 每一版叠在同一个格子里，只露当前这页：弹窗按最长的一版定高，翻页时按钮不会上下跳
              <article
                key={`${v.writtenAt}-${i}`}
                className={i === 0 ? 'edit-history-page is-current' : 'edit-history-page'}
                style={i === shown ? undefined : { visibility: 'hidden' }}
              >
                <time className="edit-history-time" dateTime={v.writtenAt} title={fullTime(v.writtenAt, lang)}>
                  {label}
                </time>
                <p className="edit-history-body">
                  <EmojiText text={plainText(v.body, '\n')} />
                </p>
              </article>
            )
          })}
        </div>
      )}
      {history.data && !complete && shown === last && <p className="edit-history-note">{t('chat.editHistoryEarlier')}</p>}
    </Dialog>
  )
}
