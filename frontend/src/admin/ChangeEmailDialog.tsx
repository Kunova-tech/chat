import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { changeEmployeeEmail, useAdminAction, type Employee, type EmployeeMail } from '../api/admin'
import { emailConflict, fieldError } from '../lib/errors'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import { TextField } from '../ui/Field'

/** 改员工的登录邮箱：谁的都能改。设没设过密码，邮件怎么发不一样，在框下面说清楚 */
export function ChangeEmailDialog({
  employee,
  onClose,
  onDone,
}: {
  employee: Employee | null
  onClose: () => void
  onDone: (result: EmployeeMail) => void
}) {
  const { t } = useTranslation()
  const [email, setEmail] = useState('')
  const change = useAdminAction((arg: { id: string; email: string }) => changeEmployeeEmail(arg.id, arg.email))
  // 换了人或重新打开，都从他现在的邮箱开始（在渲染时比较上一次的人，不用 effect）
  const [lastId, setLastId] = useState<string | null>(null)
  const id = employee?.id ?? null
  if (id !== lastId) {
    setLastId(id)
    if (employee) {
      setEmail(employee.email)
      change.reset()
    }
  }
  const trimmed = email.trim()
  const conflict = emailConflict(change.error, t)
  const showNotice = !conflict && !fieldError(change.error, 'email', t)
  return (
    <Dialog
      open={employee !== null}
      title={t('admin.changeEmail.title', { name: employee?.displayName ?? '' })}
      onClose={onClose}
      actions={
        <>
          <Button variant="quiet" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            busy={change.isPending}
            disabled={!trimmed || trimmed.toLowerCase() === employee?.email}
            onClick={() =>
              employee &&
              change.mutate(
                { id: employee.id, email: trimmed },
                {
                  onSuccess: (result) => {
                    onClose()
                    onDone(result)
                  },
                },
              )
            }
          >
            {t('admin.employees.save')}
          </Button>
        </>
      }
    >
      <div className="admin-form">
        <TextField
          label={t('admin.changeEmail.label')}
          type="email"
          value={email}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          hint={employee?.passwordSet ? t('admin.changeEmail.hintSet') : t('admin.changeEmail.hintUnset')}
          error={conflict ?? fieldError(change.error, 'email', t)}
          onChange={(e) => setEmail(e.target.value)}
        />
        {showNotice && <ErrorNotice error={change.error} />}
      </div>
    </Dialog>
  )
}
