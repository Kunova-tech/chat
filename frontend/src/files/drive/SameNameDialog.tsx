import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../ui/Button'
import { Dialog } from '../../ui/Dialog'
import { TextField } from '../../ui/Field'
import { dropConflict, resolveConflict, useConflicts } from './uploads'

/** 「名字 (1).扩展名」：另存一份时服务器起的名字（已经有 (1) 的话服务器会接着往下数） */
const copyName = (name: string) => {
  const dot = name.lastIndexOf('.')
  return dot > 0 ? `${name.slice(0, dot)} (1)${name.slice(dot)}` : `${name} (1)`
}

/**
 * 传的文件和这里的同名（ADR-0029）：问传成新版本（可以写一句改了什么）还是另存一份。
 * 一次传了好几个同名的，一个一个问
 */
export function SameNameDialog() {
  const conflicts = useConflicts()
  const current = conflicts[0]
  if (!current) return null
  // 换了一个文件就重新开一个对话框（说明清空）
  return <Ask key={current.id} id={current.id} name={current.existing.name} next={(current.existing.version ?? 1) + 1} more={conflicts.length - 1} />
}

function Ask({ id, name, next, more }: { id: string; name: string; next: number; more: number }) {
  const { t } = useTranslation()
  const [note, setNote] = useState('')
  return (
    <Dialog open title={t('drive.sameName.title', { name })} onClose={() => dropConflict(id)}>
      <form
        className="dialog-form"
        onSubmit={(e) => {
          e.preventDefault()
          resolveConflict(id, 'version', note)
        }}
      >
        <p className="dialog-text">{t('drive.sameName.body')}</p>
        <TextField
          label={t('drive.sameName.note')}
          placeholder={t('drive.sameName.notePlaceholder')}
          value={note}
          maxLength={200}
          autoFocus
          onChange={(e) => setNote(e.target.value)}
        />
        {more > 0 && <p className="files-meta">{t('drive.sameName.more', { count: more })}</p>}
        <div className="dialog-actions">
          <Button type="button" variant="quiet" onClick={() => dropConflict(id)}>
            {t('common.cancel')}
          </Button>
          <Button type="button" variant="quiet" onClick={() => resolveConflict(id, 'copy')}>
            {t('drive.sameName.copy', { name: copyName(name) })}
          </Button>
          <Button type="submit" variant="primary">
            {t('drive.sameName.version', { n: next })}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
