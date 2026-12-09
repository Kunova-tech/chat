import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { addEmployee, useAdminAction, type EmployeeMail } from '../api/admin'
import { emailConflict, fieldError } from '../lib/errors'
import { PHONE_MAX, validPhone } from '../profile/details'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import { TextField } from '../ui/Field'
import { SelectMenu } from '../ui/SelectMenu'

type Locale = 'zh-CN' | 'en'

/**
 * 管理员添加员工：真名、邮箱、电话、部门、语言（默认中文）；电话和部门可以不填。
 * 建好以后系统把临时密码发到他的邮箱，他第一次登录要换成自己的密码
 */
export function AddEmployeeDialog({
  open,
  onClose,
  onDone,
}: {
  open: boolean
  onClose: () => void
  onDone: (result: EmployeeMail) => void
}) {
  const { t } = useTranslation()
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [department, setDepartment] = useState('')
  const [locale, setLocale] = useState<Locale>('zh-CN')
  const add = useAdminAction(() =>
    addEmployee({ displayName: name.trim(), email: email.trim(), locale, phone: phone.trim(), department: department.trim() }),
  )
  const phoneInvalid = !validPhone(phone.trim())
  // 每次打开都是空白的（在渲染时比较上一次的 open，不用 effect）
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setName('')
      setEmail('')
      setPhone('')
      setDepartment('')
      setLocale('zh-CN')
      add.reset()
    }
  }
  const conflict = emailConflict(add.error, t)
  // 邮箱冲突显示在邮箱框下面，不再重复显示一条总的错误
  const showNotice =
    !conflict && !['displayName', 'email', 'phone', 'department'].some((field) => fieldError(add.error, field, t))
  return (
    <Dialog
      open={open}
      title={t('admin.addEmployee.title')}
      onClose={onClose}
      actions={
        <>
          <Button variant="quiet" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            busy={add.isPending}
            disabled={!name.trim() || !email.trim() || phoneInvalid}
            onClick={() =>
              add.mutate(undefined, {
                onSuccess: (result) => {
                  onClose()
                  onDone(result)
                },
              })
            }
          >
            {t('admin.addEmployee.confirm')}
          </Button>
        </>
      }
    >
      <div className="admin-form">
        <TextField
          label={t('admin.addEmployee.name')}
          value={name}
          maxLength={80}
          autoComplete="off"
          error={fieldError(add.error, 'displayName', t)}
          onChange={(e) => setName(e.target.value)}
        />
        <TextField
          label={t('admin.addEmployee.email')}
          type="email"
          value={email}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          error={conflict ?? fieldError(add.error, 'email', t)}
          onChange={(e) => setEmail(e.target.value)}
        />
        <TextField
          label={t('admin.addEmployee.phone')}
          hint={t('admin.addEmployee.optional')}
          type="tel"
          inputMode="tel"
          value={phone}
          maxLength={PHONE_MAX}
          autoComplete="off"
          error={phoneInvalid ? t('profile.phoneInvalid') : fieldError(add.error, 'phone', t)}
          onChange={(e) => setPhone(e.target.value)}
        />
        <TextField
          label={t('admin.addEmployee.department')}
          hint={t('admin.addEmployee.optional')}
          value={department}
          maxLength={64}
          autoComplete="off"
          error={fieldError(add.error, 'department', t)}
          onChange={(e) => setDepartment(e.target.value)}
        />
        <div className="field">
          <span className="field-label">{t('admin.addEmployee.language')}</span>
          <SelectMenu<Locale>
            value={locale}
            label={t('admin.addEmployee.language')}
            options={[
              { value: 'zh-CN', label: '中文' },
              { value: 'en', label: 'English' },
            ]}
            onChange={setLocale}
          />
        </div>
        <p className="field-hint">{t('admin.addEmployee.hint')}</p>
        {showNotice && <ErrorNotice error={add.error} />}
      </div>
    </Dialog>
  )
}
