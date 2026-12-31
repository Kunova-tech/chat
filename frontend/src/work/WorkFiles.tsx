import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { workApi, type WorkFile } from '../api/work'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { CloseIcon, DownloadIcon, FileIcon, PaperclipIcon, VideoIcon } from '../ui/icons'
import type { useUploads } from './useUploads'

/** 小图直接取原图来显示，太大的只画图标，点开才取 */
const THUMB_BYTES = 3 * 1024 * 1024
const isImage = (f: WorkFile) => /^image\/(jpeg|png|gif|webp|avif|bmp)$/.test(f.contentType)
const isVideo = (f: WorkFile) => f.contentType.startsWith('video/')

/** 取成 blob 再显示：服务器一律当附件给，不能直接当图片地址用。不用了就放掉 */
function useBlobUrl(file: WorkFile | null) {
  const [state, setState] = useState<{ id: string; url?: string; failed?: boolean } | null>(null)
  const id = file?.id
  const type = file?.contentType
  useEffect(() => {
    if (!id) return
    const stop = new AbortController()
    let url: string | undefined
    fetch(workApi.fileUrl(id), { credentials: 'include', signal: stop.signal })
      .then((res) => (res.ok ? res.arrayBuffer() : Promise.reject(new Error('refused'))))
      .then((bytes) => {
        if (stop.signal.aborted) return
        url = URL.createObjectURL(new Blob([bytes], { type }))
        setState({ id, url })
      })
      .catch(() => {
        if (!stop.signal.aborted) setState({ id, failed: true })
      })
    return () => {
      stop.abort()
      if (url) URL.revokeObjectURL(url)
    }
  }, [id, type])
  return state?.id === id ? state : null
}

function Thumb({ file }: { file: WorkFile }) {
  const picture = useBlobUrl(isImage(file) && file.size <= THUMB_BYTES ? file : null)
  if (picture?.url) return <img src={picture.url} alt="" />
  return <span aria-hidden="true">{isVideo(file) ? <VideoIcon width={18} height={18} /> : <FileIcon width={18} height={18} />}</span>
}

function Viewer({ file, onClose }: { file: WorkFile | null; onClose: () => void }) {
  const { t } = useTranslation()
  const shown = useBlobUrl(file)
  return (
    <Dialog open={file !== null} title={file?.name ?? ''} onClose={onClose} wide className="wk-viewer"
      actions={
        <>
          <a className="btn btn-quiet" href={file ? workApi.fileUrl(file.id) : undefined} download={file?.name}>
            {t('work.download')}
          </a>
          <Button onClick={onClose}>{t('common.close')}</Button>
        </>
      }>
      {!shown ? <p className="wk-soft" role="status">{t('work.loading')}</p>
        : shown.failed ? <p className="wk-soft" role="alert">{t('work.fileFailed')}</p>
          : file && isVideo(file) ? <video src={shown.url} controls playsInline /> : <img src={shown.url} alt={file?.name} />}
    </Dialog>
  )
}

/** 附件：照片、视频点了在这里看，别的文件点了下载 */
export function WorkFiles({ files, onRemove }: { files: WorkFile[]; onRemove?: (id: string) => void }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState<WorkFile | null>(null)
  if (files.length === 0) return null
  return (
    <ul className="wk-files">
      {files.map((f) => {
        const body = (
          <>
            <Thumb file={f} />
            <span className="wk-file-name name-clip">{f.name}</span>
          </>
        )
        return (
          <li key={f.id}>
            {isImage(f) || isVideo(f) ? (
              <button type="button" className="wk-file" onClick={() => setOpen(f)} title={f.name}>{body}</button>
            ) : (
              <a className="wk-file" href={workApi.fileUrl(f.id)} download={f.name} title={f.name}>
                {body}
                <DownloadIcon width={15} height={15} aria-hidden="true" />
              </a>
            )}
            {onRemove && (
              <button type="button" className="wk-icon" aria-label={t('work.removeFile', { name: f.name })} onClick={() => onRemove(f.id)}>
                <CloseIcon width={14} height={14} />
              </button>
            )}
          </li>
        )
      })}
      <Viewer file={open} onClose={() => setOpen(null)} />
    </ul>
  )
}

export function Attach({ uploads, media }: { uploads: ReturnType<typeof useUploads>; media?: boolean }) {
  const { t } = useTranslation()
  const input = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)
  return (
    <div className={`wk-attach${over ? ' is-over' : ''}`}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        setOver(false)
        if (e.dataTransfer.files.length === 0) return
        e.preventDefault()
        uploads.add([...e.dataTransfer.files])
      }}>
      <WorkFiles files={uploads.files} onRemove={uploads.remove} />
      <input ref={input} type="file" multiple hidden accept={media ? 'image/*,video/*' : undefined} aria-label={t(media ? 'work.addMedia' : 'work.addFiles')}
        onChange={(e) => {
          uploads.add([...(e.target.files ?? [])])
          e.target.value = ''
        }} />
      <Button variant="quiet" size="small" onClick={() => input.current?.click()}>
        <PaperclipIcon width={15} height={15} aria-hidden="true" />
        {t(media ? 'work.addMedia' : 'work.addFiles')}
      </Button>
      <small className="wk-soft wk-drop-hint">{t('work.dropOrPaste')}</small>
      {uploads.sending > 0 && <p className="wk-soft" role="status">{t('work.uploading', { count: uploads.sending })}</p>}
      {uploads.problem && <p className="wk-need" role="alert">{uploads.problem}</p>}
    </div>
  )
}
