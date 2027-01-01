import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { createCompany, usePlatformAction, type AiosMerchant, type AiosPlace, type CreatedCompany } from '../api/platform'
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
 * 他第一次登录先换成自己的密码，再去管理后台添加员工。
 * place 是给 AIOS 的哪个集团或公司开通（ADR-0042）：名字先填好，部门开通后自己进来；没填 AIOS 的服务器没有它
 */
export function CreateCompanyDialog({
  open,
  place,
  merchant,
  onClose,
  onCreated,
}: {
  open: boolean
  place?: AiosPlace
  merchant?: AiosMerchant
  onClose: () => void
  onCreated: (result: CreatedCompany) => void
}) {
  const { t } = useTranslation()
  const firstName = (place?.name ?? '').slice(0, 80)
  const [name, setName] = useState(firstName)
  const [admin, setAdmin] = useState<PersonForm>(emptyPerson)
  const create = usePlatformAction(() =>
    createCompany({
      name: name.trim(),
      adminName: admin.name.trim(),
      adminEmail: admin.email.trim(),
      adminPhone: admin.phone.trim(),
      adminDepartment: admin.department.trim(),
      aiosEntityId: place?.id,
    }),
  )
  // 每次打开都是空白的（在渲染时比较上一次的 open，不用 effect）
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setName(firstName)
      setAdmin(emptyPerson)
      create.reset()
    }
  }
  const showNotice = !shownInFields(create.error, ['name', ...Object.values(CREATE_FIELDS)], t)
  return (
    <Dialog
      open={open}
      title={place ? t('platform.aios.openTitle', { name: place.name }) : t('platform.create.title')}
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
      {place && (
        <dl className="platform-place">
          <div>
            <dt>{t('platform.aios.merchant')}</dt>
            <dd>{merchant?.name}</dd>
          </div>
          {place.companies.length > 0 && (
            <div>
              <dt>{t('platform.aios.outlets')}</dt>
              <dd>{place.companies.join(t('platform.aios.join'))}</dd>
            </div>
          )}
          <div>
            <dt>{t('platform.person.department')}</dt>
            <dd>{place.departmentCount > 0 ? t('platform.aios.willCome', { count: place.departmentCount }) : t('platform.aios.noneYet')}</dd>
          </div>
        </dl>
      )}
      <div className="admin-form">
        <TextField
          label={t('platform.create.name')}
          hint={place ? t('platform.aios.nameHint') : undefined}
          value={name}
          maxLength={80}
          autoComplete="off"
          error={fieldError(create.error, 'name', t)}
          onChange={(e) => setName(e.target.value)}
        />
      </div>
      <h3 className="platform-form-title">{t('platform.create.adminSection')}</h3>
      <div className="admin-form admin-form-two">
        <PersonFields value={admin} onChange={setAdmin} error={create.error} fields={place ? { ...CREATE_FIELDS, department: undefined } : CREATE_FIELDS} />
        <p className="field-hint">{t('platform.create.hint')}</p>
        {showNotice && <ErrorNotice error={create.error} />}
      </div>
    </Dialog>
  )
}
