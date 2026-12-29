import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { dismissOffline, useOfflineNotes } from '../chat/offlineEdits'
import { errorMessage } from '../lib/errors'
import { CloseIcon } from '../ui/icons'

/** 断网时改的文件，关掉以后才传好的（或者传不了的）：在下面说一声。传好了的过一会儿自己收起来 */
export function OfflineEditsNote() {
  const { t } = useTranslation()
  const note = useOfflineNotes((s) => s.notes[0])
  useEffect(() => {
    if (note?.kind !== 'saved') return
    const timer = window.setTimeout(() => dismissOffline(note.id), 8000)
    return () => window.clearTimeout(timer)
  }, [note])
  // 文件还开着时外面有一层弹窗，普通的浮层会被它盖住：用 popover 放到最上面
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (note) box.current?.showPopover?.()
  }, [note])
  if (!note) return null
  return (
    <div key={note.id} ref={box} popover="manual" className="offline-note" role="status">
      <p>
        {note.kind === 'saved' ? t('offlineEdits.saved', { name: note.name })
          : note.kind === 'copied' ? t(note.mine ? 'offlineEdits.copiedMine' : 'offlineEdits.copied', { name: note.name, copy: note.copy })
            : t('offlineEdits.failed', { name: note.name, reason: errorMessage(note.error, t) })}
      </p>
      <button type="button" className="icon-button" aria-label={t('common.close')} onClick={() => dismissOffline(note.id)}><CloseIcon /></button>
    </div>
  )
}
