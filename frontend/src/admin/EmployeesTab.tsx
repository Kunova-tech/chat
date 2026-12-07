import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useMe } from '../api/account'
import {
  deleteEmployeeAvatar,
  disable,
  editEmployeeProfile,
  enable,
  renameEmployee,
  sendPasswordLink,
  setSuperadmin,
  useAdminAction,
  useEmployees,
  type Employee,
} from '../api/admin'
import { fieldError } from '../lib/errors'
import { formatDateTime } from '../lib/format'
import { Avatar } from '../ui/Avatar'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import { TextField } from '../ui/Field'
import { PHONE_MAX, roleLine, validPhone } from '../profile/details'
import { AddEmployeeDialog } from './AddEmployeeDialog'
import { ChangeEmailDialog } from './ChangeEmailDialog'

/** 需要弹窗的操作：改名、编辑资料要填东西，其余的会改权限、发邮件、收回访问或删东西，先问一下（改邮箱和添加员工有自己的弹窗） */
type Pending = {
  kind: 'rename' | 'profile' | 'link' | 'disable' | 'makeAdmin' | 'removeAdmin' | 'deleteAvatar'
  employee: Employee
}

export function EmployeesTab() {
  const { t, i18n } = useTranslation()
  const me = useMe().data!
  const employees = useEmployees()
  const [pending, setPending] = useState<Pending | null>(null)
  const [adding, setAdding] = useState(false)
  const [emailOf, setEmailOf] = useState<Employee | null>(null)
  const [text, setText] = useState('')
  const [profile, setProfile] = useState({ department: '', jobTitle: '', phone: '' })
  const [notice, setNotice] = useState<{ text: string; tone: 'ok' | 'error' } | null>(null)
  // 所有操作共用一个：同一时间只会有一个在跑，错误显示在弹窗里（没有弹窗时显示在列表上面）
  const act = useAdminAction((job: () => Promise<unknown>) => job())

  function open(kind: Pending['kind'], employee: Employee) {
    act.reset()
    setNotice(null)
    setText(kind === 'rename' ? employee.displayName : '')
    setProfile({ department: employee.department ?? '', jobTitle: employee.jobTitle ?? '', phone: employee.phone ?? '' })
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
      case 'profile':
        return run(() =>
          editEmployeeProfile(e.id, {
            department: profile.department.trim(),
            jobTitle: profile.jobTitle.trim(),
            phone: profile.phone.trim(),
          }),
        )
      case 'link':
        return run(
          () => sendPasswordLink(e.id),
          (r) =>
            setNotice(
              (r as { mailSent: boolean }).mailSent
                ? { text: t('admin.employees.linkSent', { email: e.email }), tone: 'ok' }
                : { text: t('admin.employees.linkMailFailed'), tone: 'error' },
            ),
        )
      case 'disable':
        return run(() => disable(e.id))
      case 'makeAdmin':
        return run(() => setSuperadmin(e.id, true))
      case 'removeAdmin':
        return run(() => setSuperadmin(e.id, false))
      case 'deleteAvatar':
        return run(() => deleteEmployeeAvatar(e.id))
    }
  }

  const who = pending?.employee
  const name = who?.displayName ?? ''
  // 没设过密码的发设置链接（旧链接作废），设过的发重设链接（不清密码、不踢下线）
  const unset = who ? !who.passwordSet : false
  const titles: Record<Pending['kind'], string> = {
    rename: t('admin.employees.renameTitle', { name }),
    profile: t('admin.employees.editProfileTitle', { name }),
    link: t(unset ? 'admin.employees.resendLinkTitle' : 'admin.employees.sendLinkTitle', { name }),
    disable: t('admin.employees.disableTitle', { name }),
    makeAdmin: t('admin.employees.makeAdminTitle', { name }),
    removeAdmin: t('admin.employees.removeAdminTitle', { name }),
    deleteAvatar: t('admin.employees.deleteAvatarTitle', { name }),
  }
  const confirmLabels: Record<Pending['kind'], string> = {
    rename: t('admin.employees.save'),
    profile: t('admin.employees.save'),
    link: t('admin.employees.sendLinkConfirm'),
    disable: t('admin.employees.disableConfirm'),
    makeAdmin: t('admin.employees.makeAdminConfirm'),
    removeAdmin: t('admin.employees.removeAdminConfirm'),
    deleteAvatar: t('admin.employees.deleteAvatarConfirm'),
  }
  const dangerous = pending && ['disable', 'removeAdmin', 'deleteAvatar'].includes(pending.kind)
  const phoneInvalid = !validPhone(profile.phone.trim())
  const saveBlocked = (pending?.kind === 'rename' && !text.trim()) || (pending?.kind === 'profile' && phoneInvalid)

  const signInState = (e: Employee) =>
    !e.passwordSet
      ? t('admin.employees.noPassword')
      : e.lastSignInAt === null
        ? t('admin.employees.neverSignedIn')
        : t('admin.employees.lastSignIn', { time: formatDateTime(e.lastSignInAt, i18n.language) })

  return (
    <div>
      <div className="admin-toolbar">
        <Button
          size="small"
          onClick={() => {
            setNotice(null)
            setAdding(true)
          }}
        >
          {t('admin.employees.add')}
        </Button>
      </div>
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
                      {roleLine(e.jobTitle, e.department) && <p className="admin-meta">{roleLine(e.jobTitle, e.department)}</p>}
                      <p className="admin-badges">
                        {e.superadmin && <span className="badge badge-admin">{t('admin.employees.admin')}</span>}
                        {!active && <span className="badge">{t('admin.employees.disabled')}</span>}
                      </p>
                    </div>
                  </div>
                </td>
                <td data-label={t('admin.employees.state')} className="muted">
                  {signInState(e)}
                </td>
                <td className="admin-actions">
                  <Button variant="quiet" size="small" {...row} onClick={() => open('rename', e)}>
                    {t('admin.employees.rename')}
                  </Button>
                  <Button variant="quiet" size="small" {...row} onClick={() => open('profile', e)}>
                    {t('admin.employees.editProfile')}
                  </Button>
                  <Button
                    variant="quiet"
                    size="small"
                    {...row}
                    onClick={() => {
                      setNotice(null)
                      setEmailOf(e)
                    }}
                  >
                    {t('admin.employees.changeEmail')}
                  </Button>
                  {active && (
                    <Button variant="quiet" size="small" {...row} onClick={() => open('link', e)}>
                      {t(e.passwordSet ? 'admin.employees.sendLink' : 'admin.employees.resendLink')}
                    </Button>
                  )}
                  {active && !e.superadmin && (
                    <Button variant="quiet" size="small" {...row} onClick={() => open('makeAdmin', e)}>
                      {t('admin.employees.makeAdmin')}
                    </Button>
                  )}
                  {e.superadmin && !isMe && (
                    <Button variant="quiet" size="small" {...row} onClick={() => open('removeAdmin', e)}>
                      {t('admin.employees.removeAdmin')}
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
        {pending?.kind === 'profile' && (
          <>
            <TextField
              label={t('admin.employees.department')}
              value={profile.department}
              maxLength={64}
              error={fieldError(act.error, 'department', t)}
              onChange={(e) => setProfile({ ...profile, department: e.target.value })}
            />
            <TextField
              label={t('admin.employees.jobTitle')}
              value={profile.jobTitle}
              maxLength={64}
              error={fieldError(act.error, 'jobTitle', t)}
              onChange={(e) => setProfile({ ...profile, jobTitle: e.target.value })}
            />
            <TextField
              label={t('admin.employees.phone')}
              type="tel"
              inputMode="tel"
              value={profile.phone}
              maxLength={PHONE_MAX}
              error={phoneInvalid ? t('profile.phoneInvalid') : fieldError(act.error, 'phone', t)}
              onChange={(e) => setProfile({ ...profile, phone: e.target.value })}
            />
            <p className="field-hint">{t('admin.employees.profileHint')}</p>
          </>
        )}
        {pending?.kind === 'link' && (
          <p className="dialog-text">
            {t(unset ? 'admin.employees.resendLinkBody' : 'admin.employees.sendLinkBody', { email: who?.email })}
          </p>
        )}
        {pending?.kind === 'disable' && <p className="dialog-text">{t('admin.employees.disableBody')}</p>}
        {pending?.kind === 'makeAdmin' && <p className="dialog-text">{t('admin.employees.makeAdminBody')}</p>}
        {pending?.kind === 'removeAdmin' && <p className="dialog-text">{t('admin.employees.removeAdminBody')}</p>}
        {pending?.kind === 'deleteAvatar' && <p className="dialog-text">{t('admin.employees.deleteAvatarBody')}</p>}
        <ErrorNotice error={act.error} />
      </Dialog>

      <AddEmployeeDialog
        open={adding}
        onClose={() => setAdding(false)}
        onDone={(r) =>
          setNotice(
            r.mailSent
              ? { text: t('admin.addEmployee.added', { name: r.employee.displayName, email: r.employee.email }), tone: 'ok' }
              : { text: t('admin.addEmployee.mailFailed', { name: r.employee.displayName }), tone: 'error' },
          )
        }
      />
      <ChangeEmailDialog
        employee={emailOf}
        onClose={() => setEmailOf(null)}
        onDone={(r) =>
          setNotice(
            r.mailSent
              ? { text: t('admin.changeEmail.done', { email: r.employee.email }), tone: 'ok' }
              : { text: t('admin.changeEmail.mailFailed', { email: r.employee.email }), tone: 'error' },
          )
        }
      />
    </div>
  )
}
