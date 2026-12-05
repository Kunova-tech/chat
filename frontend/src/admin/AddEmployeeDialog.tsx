import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { addEmployee, useAdminAction, type EmployeeMail } from '../api/admin'
import { emailConflict, fieldError } from '../lib/errors'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import { TextField } from '../ui/Field'
import { SelectMenu } from '../ui/SelectMenu'

type Locale = 'zh-CN' | 'en'

/** 管理员直接添加员工：真名、邮箱、语言（默认中文）。建好以后系统发设置密码的链接 */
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
  const [locale, setLocale] = useState<Locale>('zh-CN')
  const add = useAdminAction(() => addEmployee({ displayName: name.trim(), email: email.trim(), locale }))
  // 每次打开都是空白的（在渲染时比较上一次的 open，不用 effect）
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setName('')
      setEmail('')
      setLocale('zh-CN')
      add.reset()
    }
  }
  const conflict = emailConflict(add.error, t)
  // 邮箱冲突显示在邮箱框下面，不再重复显示一条总的错误
  const showNotice = !conflict && !fieldError(add.error, 'displayName', t) && !fieldError(add.error, 'email', t)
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
            disabled={!name.trim() || !email.trim()}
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
