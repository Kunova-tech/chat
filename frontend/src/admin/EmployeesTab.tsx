import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useMe } from '../api/account'
import {
  assignUsername,
  deleteEmployeeAvatar,
  disable,
  enable,
  renameEmployee,
  resendPassword,
  setSuperadmin,
  useAdminAction,
  useEmployees,
  type Employee,
} from '../api/admin'
import { USERNAME } from '../api/platform'
import { fieldError } from '../lib/errors'
import { formatDateTime } from '../lib/format'
import { Avatar } from '../ui/Avatar'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import { TextField } from '../ui/Field'

/** 需要弹窗的操作：改名和补用户名要填东西，其余的会改权限、收回访问或删东西，先问一下 */
type Pending = {
  kind: 'rename' | 'username' | 'resend' | 'disable' | 'makeSuperadmin' | 'removeSuperadmin' | 'deleteAvatar'
  employee: Employee
}

export function EmployeesTab() {
  const { t, i18n } = useTranslation()
  const me = useMe().data!
  const employees = useEmployees()
  const [pending, setPending] = useState<Pending | null>(null)
  const [text, setText] = useState('')
  const [notice, setNotice] = useState<{ text: string; tone: 'ok' | 'error' } | null>(null)
  // 所有操作共用一个：同一时间只会有一个在跑，错误显示在弹窗里（没有弹窗时显示在列表上面）
  const act = useAdminAction((job: () => Promise<unknown>) => job())

  function open(kind: Pending['kind'], employee: Employee) {
    act.reset()
    setNotice(null)
    setText(kind === 'rename' ? employee.displayName : '')
    setPending({ kind, employee })
  }

  function run(job: () => Promise<unknown>, onDone?: (result: unknown) => void) {
    act.mutate(job, {
      onSuccess: (result) => {
        setPending(null)
        onDone?.(result)
      },
    })
  }

  function confirm() {
    if (!pending) return
    const e = pending.employee
    switch (pending.kind) {
      case 'rename':
        return run(() => renameEmployee(e.id, text.trim()))
      case 'username':
        return run(
          () => assignUsername(e.id, text.trim().toLowerCase()),
          (r) => {
            const done = r as { username: string; mailSent: boolean }
            setNotice(
              done.mailSent
                ? { text: t('admin.employees.assigned', { username: done.username }), tone: 'ok' }
                : { text: t('admin.employees.assignedMailFailed'), tone: 'error' },
            )
          },
        )
      case 'resend':
        return run(
          () => resendPassword(e.id),
          (r) =>
            setNotice(
              (r as { mailSent: boolean }).mailSent
                ? { text: t('admin.employees.resent', { email: e.email }), tone: 'ok' }
                : { text: t('admin.applications.mailFailed'), tone: 'error' },
            ),
        )
      case 'disable':
        return run(() => disable(e.id))
      case 'makeSuperadmin':
        return run(() => setSuperadmin(e.id, true))
      case 'removeSuperadmin':
        return run(() => setSuperadmin(e.id, false))
      case 'deleteAvatar':
        return run(() => deleteEmployeeAvatar(e.id))
    }
  }

  const who = pending?.employee
  const name = who?.displayName ?? ''
  const titles: Record<Pending['kind'], string> = {
    rename: t('admin.employees.renameTitle', { name }),
    username: t('admin.employees.assignTitle', { name }),
    resend: t('admin.employees.resendTitle', { name }),
    disable: t('admin.employees.disableTitle', { name }),
    makeSuperadmin: t('admin.employees.makeSuperadminTitle', { name }),
    removeSuperadmin: t('admin.employees.removeSuperadminTitle', { name }),
    deleteAvatar: t('admin.employees.deleteAvatarTitle', { name }),
  }
  const confirmLabels: Record<Pending['kind'], string> = {
    rename: t('admin.employees.save'),
    username: t('admin.employees.save'),
    resend: t('admin.employees.resendConfirm'),
    disable: t('admin.employees.disableConfirm'),
    makeSuperadmin: t('admin.employees.makeSuperadminConfirm'),
    removeSuperadmin: t('admin.employees.removeSuperadminConfirm'),
    deleteAvatar: t('admin.employees.deleteAvatarConfirm'),
  }
  const dangerous = pending && ['resend', 'disable', 'removeSuperadmin', 'deleteAvatar'].includes(pending.kind)
  // 补用户名：和服务器同样的规则，不合格就说出规则、不让提交
  const newUsername = text.trim().toLowerCase()
  const usernameBad = pending?.kind === 'username' && newUsername !== '' && !USERNAME.test(newUsername)
  const saveBlocked =
    (pending?.kind === 'rename' && !text.trim()) || (pending?.kind === 'username' && !USERNAME.test(newUsername))
  const serverUsernameError = fieldError(act.error, 'username', t)

  const signInState = (e: Employee) =>
    e.lastSignInAt === null
      ? t('admin.employees.neverSignedIn')
      : e.mustChangePassword
        ? t('admin.employees.mustChange')
        : t('admin.employees.lastSignIn', { time: formatDateTime(e.lastSignInAt, i18n.language) })

  return (
    <div>
      <div role="status">
        {notice && <div className={`notice notice-${notice.tone}`}>{notice.text}</div>}
      </div>
      {!pending && <ErrorNotice error={act.error} />}
      <ErrorNotice error={employees.error} />
      {employees.isPending && <p className="empty">{t('common.loading')}</p>}
      {employees.data?.length === 0 && <p className="empty">{t('admin.employees.empty')}</p>}

      <table className="rows admin-table">
        <thead>
          <tr>
            <th scope="col">{t('admin.employees.name')}</th>
            <th scope="col">{t('admin.employees.account')}</th>
            <th scope="col">{t('admin.employees.state')}</th>
            <th scope="col">
              <span className="visually-hidden">{t('common.actions')}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {employees.data?.map((e) => {
            const isMe = e.id === me.id
            const active = e.status === 'active'
            const nameId = `employee-${e.id}`
            // 按钮的名字只有「停用」这样几个字，靠 aria-describedby 告诉读屏软件是哪一行
            const row = { 'aria-describedby': nameId }
            return (
              <tr key={e.id} className={active ? undefined : 'is-disabled'}>
                <td data-label={t('admin.employees.name')}>
                  <div className="admin-person">
                    <Avatar name={e.displayName} seed={e.id} size={32} src={e.avatarUrl} />
                    <div className="admin-person-text">
                      <p className="admin-name name-wrap" id={nameId}>
                        {e.displayName}
                        {isMe && <span className="muted">{t('common.you')}</span>}
                      </p>
                      <p className="admin-meta">{e.email}</p>
                      <p className="admin-badges">
                        {e.superadmin && <span className="badge badge-admin">{t('admin.employees.superadmin')}</span>}
                        {!active && <span className="badge">{t('admin.employees.disabled')}</span>}
                      </p>
                    </div>
                  </div>
                </td>
                <td data-label={t('admin.employees.account')} className="admin-wrap">
                  {e.username ?? <span className="muted">{t('admin.employees.noUsername')}</span>}
                </td>
                <td data-label={t('admin.employees.state')} className="muted">
                  {signInState(e)}
                </td>
                <td className="admin-actions">
                  <Button variant="quiet" size="small" {...row} onClick={() => open('rename', e)}>
                    {t('admin.employees.rename')}
                  </Button>
                  {e.username === null && (
                    <Button variant="quiet" size="small" {...row} onClick={() => open('username', e)}>
                      {t('admin.employees.assignUsername')}
                    </Button>
                  )}
                  {e.username !== null && active && !isMe && (
                    <Button variant="quiet" size="small" {...row} onClick={() => open('resend', e)}>
                      {t('admin.employees.resend')}
                    </Button>
                  )}
                  {active && !e.superadmin && (
                    <Button variant="quiet" size="small" {...row} onClick={() => open('makeSuperadmin', e)}>
                      {t('admin.employees.makeSuperadmin')}
                    </Button>
                  )}
                  {e.superadmin && !isMe && (
                    <Button variant="quiet" size="small" {...row} onClick={() => open('removeSuperadmin', e)}>
                      {t('admin.employees.removeSuperadmin')}
                    </Button>
                  )}
                  {e.avatarUrl && (
                    <Button variant="quiet" size="small" {...row} onClick={() => open('deleteAvatar', e)}>
                      {t('admin.employees.deleteAvatar')}
                    </Button>
                  )}
                  {active && !isMe && (
                    <Button variant="quiet" size="small" {...row} onClick={() => open('disable', e)}>
                      {t('admin.employees.disable')}
                    </Button>
                  )}
                  {!active && (
                    <Button
                      variant="quiet"
                      size="small"
                      {...row}
                      onClick={() => {
                        act.reset()
                        setNotice(null)
                        run(() => enable(e.id))
                      }}
                    >
                      {t('admin.employees.enable')}
                    </Button>
                  )}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>

      <Dialog
        open={pending !== null}
        title={pending ? titles[pending.kind] : ''}
        onClose={() => setPending(null)}
        actions={
          <>
            <Button variant="quiet" onClick={() => setPending(null)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant={dangerous ? 'danger' : 'primary'}
              busy={act.isPending}
              disabled={saveBlocked}
              onClick={confirm}
            >
              {pending ? confirmLabels[pending.kind] : ''}
            </Button>
          </>
        }
      >
        {pending?.kind === 'rename' && (
          <TextField
            label={t('admin.employees.renameLabel')}
            value={text}
            maxLength={80}
            error={fieldError(act.error, 'displayName', t)}
            onChange={(e) => setText(e.target.value)}
          />
        )}
        {pending?.kind === 'username' && (
          <div className="admin-form">
            <label className="field-label" htmlFor="assign-username">
              {t('admin.employees.assignLabel')}
            </label>
            <div className="admin-username-row">
              <input
                id="assign-username"
                className="input"
                value={text}
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                aria-invalid={usernameBad || serverUsernameError ? true : undefined}
                aria-describedby="assign-username-rule assign-username-hint"
                onChange={(e) => setText(e.target.value)}
              />
              <span className="admin-suffix">@{me.companyCode}</span>
            </div>
            <p id="assign-username-rule" className={usernameBad || serverUsernameError ? 'field-error' : 'field-hint'}>
              {usernameBad ? t('admin.applications.invalid') : (serverUsernameError ?? t('admin.applications.invalid'))}
            </p>
            <p id="assign-username-hint" className="field-hint">
              {t('admin.employees.assignHint', { code: me.companyCode })}
            </p>
          </div>
        )}
        {pending?.kind === 'resend' && <p className="dialog-text">{t('admin.employees.resendBody', { email: who?.email })}</p>}
        {pending?.kind === 'disable' && <p className="dialog-text">{t('admin.employees.disableBody')}</p>}
        {pending?.kind === 'makeSuperadmin' && <p className="dialog-text">{t('admin.employees.makeSuperadminBody')}</p>}
        {pending?.kind === 'removeSuperadmin' && <p className="dialog-text">{t('admin.employees.removeSuperadminBody')}</p>}
        {pending?.kind === 'deleteAvatar' && <p className="dialog-text">{t('admin.employees.deleteAvatarBody')}</p>}
        <ErrorNotice error={act.error} />
      </Dialog>
    </div>
  )
}
