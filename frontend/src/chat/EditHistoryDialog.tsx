import { useTranslation } from 'react-i18next'
import { ApiError } from '../api/client'
import { useEditHistory } from '../api/conversations'
import type { Message } from '../api/types'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import { EmojiText } from './EmojiImg'
import { editedTime, fullTime } from './messageFormat'
import { plainText } from './inlineImages'

/**
 * 编辑记录：这条消息的每一版，现在的在最上面，最下面是原文。会话里的人都能看。
 * 点气泡下面的「编辑于 …」（手机上是长按面板顶部那行）打开。
 */
export function EditHistoryDialog({ message, open, onClose }: { message: Message; open: boolean; onClose: () => void }) {
  const { t, i18n } = useTranslation()
  const lang = i18n.language
  const history = useEditHistory(message, open)
  const versions = history.data?.versions ?? []
  const complete = history.data?.complete ?? true
  const recalled = history.error instanceof ApiError && history.error.code === 'message_deleted'

  return (
    <Dialog
      open={open}
      title={t('chat.editHistoryTitle')}
      onClose={onClose}
      className="edit-history-dialog"
      actions={
        <Button type="button" variant="quiet" onClick={onClose}>
          {t('common.close')}
        </Button>
      }
    >
      {history.isLoading && <p className="dialog-text muted">{t('common.loading')}</p>}
      {recalled ? (
        <p className="dialog-text">{t('chat.editHistoryDeleted')}</p>
      ) : history.error ? (
        <ErrorNotice error={history.error} />
      ) : null}
      {versions.length > 0 && (
        <ol className="edit-history">
          {versions.map((v, i) => {
            const at = editedTime(v.writtenAt, lang)
            const original = complete && i === versions.length - 1
            const label = original
              ? t('chat.editHistoryOriginal', { time: at })
              : i === 0
                ? `${t('chat.editHistoryNow')} · ${t('chat.editedAt', { time: at })}`
                : t('chat.editedAt', { time: at })
            return (
              <li key={`${v.writtenAt}-${i}`} className={i === 0 ? 'is-current' : undefined}>
                <time className="edit-history-time" dateTime={v.writtenAt} title={fullTime(v.writtenAt, lang)}>
                  {label}
                </time>
                <p className="edit-history-body">
                  <EmojiText text={plainText(v.body, '\n')} />
                </p>
              </li>
            )
          })}
        </ol>
      )}
      {history.data && !complete && <p className="edit-history-note">{t('chat.editHistoryEarlier')}</p>}
    </Dialog>
  )
}
