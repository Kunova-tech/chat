import { useMutation } from '@tanstack/react-query'
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import { blankFile, NEW_FILE_TYPE, newFileName, type NewFileKind } from './newFile'
import { FileBadgeIcon } from './parts'

/** 新建表格、文档、演示：填名字（已经填好一个）。onCreate 拿到的是空白文件，传上去、发出去由调用的地方做 */
export function NewFileDialog({ kind, hint, submitLabel, onCreate, onClose }: {
  kind: NewFileKind
  /** 建好放在哪、谁看得到 */
  hint?: string
  submitLabel: string
  onCreate: (file: File) => Promise<unknown>
  onClose: () => void
}) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const [name, setName] = useState(() =>
    t('newFile.defaultName', { kind: t(`newFile.kind.${kind}`), date: new Date().toLocaleDateString(i18n.language, { month: 'short', day: 'numeric' }) }))
  const create = useMutation({
    mutationFn: async () => onCreate(await blankFile(kind, newFileName(name, kind), i18n.language)),
    onSuccess: onClose,
  })
  // 正在传：Esc、取消都先不关，不然不知道到底建了没有
  const close = () => {
    if (!create.isPending) onClose()
  }
  return (
    <Dialog open title={t(`newFile.title.${kind}`)} className="new-file-dialog" holdOpen onClose={close}>
      <form className="dialog-form" onSubmit={(e) => {
        e.preventDefault()
        if (name.trim() && !create.isPending) create.mutate()
      }}>
        <div className="field">
          <label className="field-label" htmlFor={id}>{t('newFile.name')}</label>
          <div className="field-control new-file-name">
            <FileBadgeIcon file={{ fileName: `a.${kind}`, mimeType: NEW_FILE_TYPE[kind] }} />
            <input id={id} className="input" value={name} maxLength={120} autoFocus autoComplete="off" enterKeyHint="done"
              aria-describedby={hint ? `${id}-hint` : undefined}
              onFocus={(e) => e.currentTarget.select()} onChange={(e) => setName(e.target.value)} />
            <span className="new-file-ext" aria-hidden="true">.{kind}</span>
          </div>
          {hint && <p className="field-hint" id={`${id}-hint`}>{hint}</p>}
        </div>
        <ErrorNotice error={create.error} />
        <div className="dialog-actions">
          <Button type="button" variant="quiet" disabled={create.isPending} onClick={close}>{t('common.cancel')}</Button>
          <Button type="submit" disabled={!name.trim()} busy={create.isPending}>{submitLabel}</Button>
        </div>
      </form>
    </Dialog>
  )
}
