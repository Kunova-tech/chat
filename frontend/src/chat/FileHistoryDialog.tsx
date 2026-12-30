import { useTranslation } from 'react-i18next'
import type { FileHistory } from '../api/fileVersions'
import { useRestoreVersion } from '../api/fileVersions'
import { fileUrl, formatSize } from '../api/files'
import { fileTime } from '../files/fileKind'
import { PersonAvatar } from './PersonAvatar'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import { DownloadIcon, EyeIcon, UndoIcon } from '../ui/icons'

/** 聊天里一个文件的版本历史（ADR-0039）：谁改的、什么时候；旧的能看、下载、恢复（恢复是再加一版，不会丢掉现在的） */
export function FileHistoryDialog({ history, fileName, shown, onView, onClose }: {
  history: FileHistory
  fileName: string
  /** 正在看第几版 */
  shown: number
  onView: (version: number) => void
  onClose: () => void
}) {
  const { t, i18n } = useTranslation()
  const restore = useRestoreVersion(history.id)
  return (
    <Dialog open title={t('drive.versions.title')} onClose={onClose}
      actions={<Button type="button" variant="quiet" onClick={onClose}>{t('common.close')}</Button>}>
      {restore.isError && <ErrorNotice error={restore.error} />}
      <ol className="drive-versions file-history">
        {history.versions.map((v) => {
          const name = v.byName ?? t('chat.formerMember')
          const looking = v.number === shown
          return (
            <li key={v.number} className={`drive-version${looking ? ' is-viewing' : ''}`}>
              <PersonAvatar name={name} userId={v.by} size={28} />
              <div className="drive-version-main">
                <p className="drive-version-title">
                  <strong>{t('drive.versions.number', { n: v.number })}</strong>
                  {v.current && <span className="drive-tag">{t('drive.versions.current')}</span>}
                  <span className="files-meta drive-version-size">{formatSize(v.size, i18n.language)}</span>
                </p>
                <p className="files-meta">{name} · {fileTime(v.at, i18n.language, t)}</p>
                <div className="drive-version-actions">
                  {!looking && (
                    <button type="button" className="btn btn-quiet btn-small" onClick={() => onView(v.number)}>
                      <EyeIcon />
                      {t('drive.versions.view')}
                    </button>
                  )}
                  {!v.current && history.canRestore && (
                    <button type="button" className="btn btn-quiet btn-small" disabled={restore.isPending}
                      onClick={() => restore.mutate(v.number, { onSuccess: (now) => onView(now.version) })}>
                      <UndoIcon />
                      {t('drive.versions.restore')}
                    </button>
                  )}
                  <a className="files-act" href={fileUrl(history.id, true, v.number)} download={fileName}
                    aria-label={t('drive.versions.download', { n: v.number })}>
                    <DownloadIcon />
                  </a>
                </div>
              </div>
            </li>
          )
        })}
      </ol>
    </Dialog>
  )
}
