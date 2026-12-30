import { useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiError } from '../../api/client'
import {
  driveKey,
  uploadToDrive,
  useDriveExtras,
  useVersions,
  versionContentUrl,
  type DriveItem,
  type DriveVersion,
} from '../../api/drive'
import { formatSize } from '../../api/files'
import { PersonAvatar } from '../../chat/PersonAvatar'
import { Button } from '../../ui/Button'
import { ErrorNotice } from '../../ui/ErrorNotice'
import { CloseIcon, DownloadIcon, EyeIcon, UndoIcon, UploadIcon } from '../../ui/icons'
import { fileTime } from '../fileKind'

const extension = (name: string) => {
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
}

/**
 * 版本历史（ADR-0029）：每一版谁传的、什么时候、写了什么；旧版本能看、下载、恢复成这一版（能编辑的人）。
 * 能编辑的人也能在这里传新版本（同一种文件），写一句改了什么
 */
export function VersionsPanel({
  item,
  viewing,
  onView,
  onChanging,
  onChanged,
  onClose,
}: {
  item: DriveItem
  /** 正在看的旧版本（null 是最新的） */
  viewing: DriveVersion | null
  onView: (v: DriveVersion | null) => void
  /** 要传新版本、恢复旧版本了：编辑器开着的话先关掉、等改动存好。返回 false 是没等到（别人还开着），就不动 */
  onChanging?: () => Promise<boolean>
  /** 换好了（或者没成）：编辑器可以再打开 */
  onChanged?: () => void
  onClose: () => void
}) {
  const { t, i18n } = useTranslation()
  const history = useVersions(item.id)
  const { restoreVersion } = useDriveExtras()
  const client = useQueryClient()
  const input = useRef<HTMLInputElement>(null)
  const [picked, setPicked] = useState<File | null>(null)
  const [note, setNote] = useState('')
  const [progress, setProgress] = useState<number | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [restoring, setRestoring] = useState(false)
  const data = history.data
  const ready = async () => {
    if (onChanging && !(await onChanging())) throw new ApiError(409, 'drive_still_open')
  }

  const restore = async (versionId: string) => {
    setError(null)
    setRestoring(true)
    try {
      await ready()
      await restoreVersion.mutateAsync({ id: item.id, versionId })
      onView(null)
    } catch (e) {
      setError(e)
    } finally {
      setRestoring(false)
      onChanged?.()
    }
  }

  const send = async () => {
    if (!picked) return
    setError(null)
    setProgress(0)
    try {
      await ready()
      await uploadToDrive(picked, null, null, setProgress, undefined, null, { id: item.id, note })
      setPicked(null)
      setNote('')
      onView(null)
    } catch (e) {
      setError(e)
    } finally {
      setProgress(null)
      onChanged?.()
      void client.invalidateQueries({ queryKey: driveKey })
    }
  }

  const when = (iso: string) => fileTime(iso, i18n.language, t)
  return (
    <aside className="drive-side" aria-label={t('drive.versions.title')}>
      <header className="drive-side-head">
        <div>
          <h2>{t('drive.versions.title')}</h2>
          {data && <p className="files-meta">{t('drive.versions.count', { name: data.name, count: data.versions.filter((v) => !v.current).length })}</p>}
        </div>
        <button type="button" className="files-act" aria-label={t('common.close')} onClick={onClose}>
          <CloseIcon />
        </button>
      </header>

      {data?.canEdit && (
        <div className="drive-side-upload">
          {picked ? (
            <form
              className="drive-version-form"
              onSubmit={(e) => {
                e.preventDefault()
                void send()
              }}
            >
              <p className="name-clip">{picked.name}</p>
              <input
                className="input"
                aria-label={t('drive.sameName.note')}
                placeholder={t('drive.sameName.notePlaceholder')}
                value={note}
                maxLength={200}
                onChange={(e) => setNote(e.target.value)}
              />
              {progress !== null && (
                <span className="drive-bar">
                  <i style={{ width: `${Math.round(progress * 100)}%` }} />
                </span>
              )}
              <div className="drive-version-actions">
                <Button type="button" variant="quiet" size="small" disabled={progress !== null} onClick={() => setPicked(null)}>
                  {t('common.cancel')}
                </Button>
                <Button type="submit" size="small" busy={progress !== null}>
                  {t('drive.sameName.version', { n: data.current + 1 })}
                </Button>
              </div>
            </form>
          ) : (
            <Button type="button" variant="quiet" size="small" onClick={() => input.current?.click()}>
              <UploadIcon />
              {t('drive.versions.upload')}
            </Button>
          )}
          <input
            ref={input}
            type="file"
            hidden
            data-testid="version-file-input"
            onChange={(e) => {
              const file = e.target.files?.[0]
              e.target.value = ''
              if (!file) return
              if (extension(file.name) !== extension(item.name)) {
                setError(new ApiError(400, 'drive_version_type'))
                return
              }
              setError(null)
              setPicked(file)
            }}
          />
        </div>
      )}
      {error !== null && <div className="drive-side-error"><ErrorNotice error={error} /></div>}

      {history.isError && <ErrorNotice error={history.error} />}
      <ol className="drive-versions">
        {data?.versions.map((v) => {
          const name = v.byName ?? t('chat.formerMember')
          const looking = v.current ? viewing === null : viewing?.id === v.id
          return (
            <li key={v.number} className={`drive-version${looking ? ' is-viewing' : ''}`}>
              <PersonAvatar name={name} userId={v.by} size={28} />
              <div className="drive-version-main">
                <p className="drive-version-title">
                  <strong>{t('drive.versions.number', { n: v.number })}</strong>
                  {v.current && <span className="drive-tag">{t('drive.versions.current')}</span>}
                  <span className="files-meta drive-version-size">{formatSize(v.size, i18n.language)}</span>
                </p>
                <p className="files-meta">
                  {name} · {when(v.at)}
                  {v.restoredFrom ? ` · ${t('drive.versions.restoredFrom', { n: v.restoredFrom })}` : ''}
                </p>
                {v.note && <p className="drive-version-note">{v.note}</p>}
                <div className="drive-version-actions">
                  {!looking && (
                    <button type="button" className="btn btn-quiet btn-small" onClick={() => onView(v.current ? null : v)}>
                      <EyeIcon />
                      {t(v.current ? 'drive.versions.latest' : 'drive.versions.view')}
                    </button>
                  )}
                  {!v.current && data.canEdit && (
                    <button
                      type="button"
                      className="btn btn-quiet btn-small"
                      disabled={restoring}
                      onClick={() => void restore(v.id!)}
                    >
                      <UndoIcon />
                      {t('drive.versions.restore')}
                    </button>
                  )}
                  <a
                    className="files-act"
                    href={v.current ? `/api/drive/items/${item.id}/content?download=true` : versionContentUrl(item.id, v.id!, true)}
                    download={item.name}
                    aria-label={t('drive.versions.download', { n: v.number })}
                  >
                    <DownloadIcon />
                  </a>
                </div>
              </div>
            </li>
          )
        })}
      </ol>
      {data && (
        <p className="drive-side-foot files-meta">
          {t(item.channelId ? 'drive.versions.footTeam' : 'drive.versions.foot', {
            keep: data.keep,
            days: data.keepDays,
            size: formatSize(data.bytes, i18n.language),
          })}
        </p>
      )}
    </aside>
  )
}
