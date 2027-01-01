import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { createDepartment, updateDepartment, useAdminAction, type DepartmentRow } from '../api/admin'
import { fieldError } from '../lib/errors'
import { departmentLabel } from '../profile/details'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import { TextField } from '../ui/Field'
import { BuildingIcon } from '../ui/icons'
import { EmojiPanel } from '../chat/EmojiPanel'
import { Emoji } from '../chat/EmojiImg'

/**
 * 新建或修改部门：中文名、英文名两格，至少填一个（ADR-0026）；上面一个图标（表情），点了在下面展开表情面板。
 * 跟着 AIOS 的部门（ADR-0042）名字在 AIOS 改，这里只有中文名和图标
 */
export function DepartmentDialog({
  department,
  chatOnly = false,
  onClose,
}: {
  department: DepartmentRow | null
  /** 公司的部门跟着 AIOS：新建的只在 chat，写明白 */
  chatOnly?: boolean
  onClose: () => void
}) {
  const { t, i18n } = useTranslation()
  const [nameZh, setNameZh] = useState(department?.nameZh ?? '')
  const [nameEn, setNameEn] = useState(department?.nameEn ?? '')
  const [icon, setIcon] = useState(department?.icon ?? '')
  const [picking, setPicking] = useState(false)
  const names = { nameZh: nameZh.trim(), nameEn: nameEn.trim(), icon }
  const save = useAdminAction(() => (department ? updateDepartment(department.id, names) : createDepartment(names)))
  const empty = !names.nameZh && !names.nameEn
  const fromAios = !!department?.aiosId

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
        <p className="dialog-text">
          {fromAios
            ? t('admin.aios.dialogLead', { name: department.nameEn })
            : t(chatOnly ? 'admin.aios.createLead' : 'admin.departments.dialogLead')}
        </p>
        <div className="dept-icon-field">
          <span className="field-label">{t('admin.departments.icon')}</span>
          <div className="dept-icon-row">
            <span className="department-icon is-mid" aria-hidden="true">
              {icon ? <Emoji emoji={icon} /> : <BuildingIcon width={22} height={22} />}
            </span>
            <Button type="button" variant="quiet" size="small" aria-expanded={picking} onClick={() => setPicking((v) => !v)}>
              {icon ? t('admin.departments.iconChange') : t('admin.departments.iconPick')}
            </Button>
            {icon && (
              <Button type="button" variant="text" size="small" onClick={() => setIcon('')}>
                {t('admin.departments.iconClear')}
              </Button>
            )}
          </div>
          {picking && (
            <div className="topic-icon-panel">
              <EmojiPanel
                isPressed={(e) => e === icon}
                onPick={(e) => {
                  setIcon(e)
                  setPicking(false)
                }}
              />
            </div>
          )}
        </div>
        <TextField
          label={t('admin.departments.nameZh')}
          placeholder={t('admin.departments.nameZhPlaceholder')}
          value={nameZh}
          maxLength={64}
          autoFocus
          onChange={(e) => setNameZh(e.target.value)}
          error={fieldError(save.error, 'nameZh', t)}
        />
        {!fromAios && (
          <TextField
            label={t('admin.departments.nameEn')}
            placeholder={t('admin.departments.nameEnPlaceholder')}
            value={nameEn}
            maxLength={64}
            onChange={(e) => setNameEn(e.target.value)}
            error={fieldError(save.error, 'nameEn', t)}
          />
        )}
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
