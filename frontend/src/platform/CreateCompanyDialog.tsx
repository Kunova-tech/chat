import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { createCompany, usePlatformAction, type CreatedCompany } from '../api/platform'
import { fieldError } from '../lib/errors'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import { TextField } from '../ui/Field'
import { emptyPerson, personReady, shownInFields, type PersonForm } from './person'
import { PersonFields } from './PersonFields'

/** 管理员四个框在「开公司」接口里的字段名 */
const CREATE_FIELDS = { name: 'adminName', email: 'adminEmail', phone: 'adminPhone', department: 'adminDepartment' }

/**
 * 开一家新公司：公司名称加第一位管理员。建好以后系统把临时密码发到管理员的邮箱，
 * 他第一次登录先换成自己的密码，再去管理后台添加员工
 */
export function CreateCompanyDialog({
  open,
  onClose,
  onCreated,
}: {
  open: boolean
  onClose: () => void
  onCreated: (result: CreatedCompany) => void
}) {
  const { t } = useTranslation()
  const [name, setName] = useState('')
  const [admin, setAdmin] = useState<PersonForm>(emptyPerson)
  const create = usePlatformAction(() =>
    createCompany({
      name: name.trim(),
      adminName: admin.name.trim(),
      adminEmail: admin.email.trim(),
      adminPhone: admin.phone.trim(),
      adminDepartment: admin.department.trim(),
    }),
  )
  // 每次打开都是空白的（在渲染时比较上一次的 open，不用 effect）
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setName('')
      setAdmin(emptyPerson)
      create.reset()
    }
  }
  const showNotice = !shownInFields(create.error, ['name', ...Object.values(CREATE_FIELDS)], t)
  return (
    <Dialog
      open={open}
      title={t('platform.create.title')}
      onClose={onClose}
      className="add-employee-dialog"
      actions={
        <>
          <Button variant="quiet" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            busy={create.isPending}
            disabled={!name.trim() || !personReady(admin)}
            onClick={() =>
              create.mutate(undefined, {
                onSuccess: (result) => {
                  onClose()
                  onCreated(result)
                },
              })
            }
          >
            {t('platform.create.confirm')}
          </Button>
        </>
      }
    >
      <div className="admin-form">
        <TextField
          label={t('platform.create.name')}
          value={name}
          maxLength={80}
          autoComplete="off"
          error={fieldError(create.error, 'name', t)}
          onChange={(e) => setName(e.target.value)}
        />
      </div>
      <h3 className="platform-form-title">{t('platform.create.adminSection')}</h3>
      <div className="admin-form admin-form-two">
        <PersonFields value={admin} onChange={setAdmin} error={create.error} fields={CREATE_FIELDS} />
        <p className="field-hint">{t('platform.create.hint')}</p>
        {showNotice && <ErrorNotice error={create.error} />}
      </div>
    </Dialog>
  )
}
