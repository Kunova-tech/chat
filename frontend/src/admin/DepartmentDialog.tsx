import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { createDepartment, updateDepartment, useAdminAction, type DepartmentRow } from '../api/admin'
import { fieldError } from '../lib/errors'
import { departmentLabel } from '../profile/details'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import { TextField } from '../ui/Field'

/** 新建或修改部门：中文名、英文名两格，至少填一个（ADR-0026） */
export function DepartmentDialog({ department, onClose }: { department: DepartmentRow | null; onClose: () => void }) {
  const { t, i18n } = useTranslation()
  const [nameZh, setNameZh] = useState(department?.nameZh ?? '')
  const [nameEn, setNameEn] = useState(department?.nameEn ?? '')
  const names = { nameZh: nameZh.trim(), nameEn: nameEn.trim() }
  const save = useAdminAction(() => (department ? updateDepartment(department.id, names) : createDepartment(names)))
  const empty = !names.nameZh && !names.nameEn

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (empty) return
    save.mutate(undefined, { onSuccess: onClose })
  }

  const fieldErrors = ['nameZh', 'nameEn'].some((f) => fieldError(save.error, f, t))
  return (
    <Dialog
      open
      title={
        department
          ? t('admin.departments.editTitle', { name: departmentLabel(department, i18n.language) })
          : t('admin.departments.createTitle')
      }
      onClose={onClose}
      className="department-dialog"
    >
      <form className="admin-form" onSubmit={submit} noValidate>
        <p className="dialog-text">{t('admin.departments.dialogLead')}</p>
        <TextField
          label={t('admin.departments.nameZh')}
          placeholder={t('admin.departments.nameZhPlaceholder')}
          value={nameZh}
          maxLength={64}
          autoFocus
          onChange={(e) => setNameZh(e.target.value)}
          error={fieldError(save.error, 'nameZh', t)}
        />
        <TextField
          label={t('admin.departments.nameEn')}
          placeholder={t('admin.departments.nameEnPlaceholder')}
          value={nameEn}
          maxLength={64}
          onChange={(e) => setNameEn(e.target.value)}
          error={fieldError(save.error, 'nameEn', t)}
        />
        {!fieldErrors && <ErrorNotice error={save.error} />}
        <div className="dialog-actions">
          <Button type="button" variant="quiet" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" busy={save.isPending} disabled={empty}>
            {t('admin.departments.save')}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
