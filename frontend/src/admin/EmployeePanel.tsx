import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { editEmployeeProfile, renameEmployee, useAdminAction, type Employee } from '../api/admin'
import { fieldError } from '../lib/errors'
import { PHONE_MAX, validPhone } from '../profile/details'
import { Avatar } from '../ui/Avatar'
import { Button } from '../ui/Button'
import { PickField } from '../ui/PickField'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import { TextField } from '../ui/Field'
import { Switch } from '../ui/Switch'
import { departmentLabel } from '../profile/details'
import { formatDateTime } from '../lib/format'
import { useDepartmentOptions } from './departments'
import { DriveQuotaSection } from './DriveQuotaSection'

/** 面板里要先问一下的操作，由员工页弹确认框 */
export type PanelAsk =
  | 'link'
  | 'makeAdmin'
  | 'removeAdmin'
  | 'makePlatformAdmin'
  | 'removePlatformAdmin'
  | 'deleteAvatar'
  | 'delete'

/**
 * 「管理」面板：一个员工的所有编辑都在这里（启用、停用在列表上）。
 * 资料（名字、部门、电话）一起保存；部门从现有的里选，也可以写新的；改邮箱、发链接、管理员、删照片、删除员工各自弹确认框。
 * 电脑上从右边滑出，手机上整屏。换人时用 key 重新挂载，表单从他现在的资料开始。
 * inline（电脑上的名单加详情，2026-12 草图「管理 B」）：不弹出来，直接放在名单右边；上面是头像、名字、邮箱，
 * 下面一排是状态（带启用开关）、上次登录、加入时间
 */
export function EmployeePanel({
  employee: e,
  isMe,
  canGrantPlatformAdmin,
  onClose,
  onAsk,
  onChangeEmail,
  notice,
  inline = false,
  onToggleActive,
}: {
  employee: Employee
  isMe: boolean
  /** 看的人是超级管理员：能把员工设为（或取消）超级管理员 */
  canGrantPlatformAdmin: boolean
  onClose: () => void
  onAsk: (kind: PanelAsk) => void
  onChangeEmail: () => void
  /** 列表上的提示（链接已发、邮箱已改）：面板挡住了列表，在面板里也显示 */
  notice: { text: string; tone: 'ok' | 'error' } | null
  /** 放在名单右边，不弹出来 */
  inline?: boolean
  /** 启用、停用（inline 时开关在面板里；停用由员工页先问） */
  onToggleActive?: () => void
}) {
  const { t, i18n } = useTranslation()
  const active = e.status === 'active'
  // 超级管理员：别人不能在这里停用、删除、取消管理员、改他的邮箱（服务器也拒绝）；他自己改自己的邮箱可以
  const guarded = e.platformAdmin === true && !isMe
  const departments = useDepartmentOptions()
  // 部门按界面语言显示名字，交给服务器的也是这个名字（服务器认中文名、英文名）
  const currentDepartment = departmentLabel(e.department, i18n.language)
  const [form, setForm] = useState({
    displayName: e.displayName,
    department: currentDepartment,
    phone: e.phone ?? '',
  })
  const [saved, setSaved] = useState(false)
  // 名字和资料卡是两个接口：只交改了的那个
  const save = useAdminAction(async () => {
    const name = form.displayName.trim()
    const profile = { department: form.department.trim(), phone: form.phone.trim() }
    if (name !== e.displayName) await renameEmployee(e.id, name)
    if (profile.department !== currentDepartment || profile.phone !== (e.phone ?? '')) {
      await editEmployeeProfile(e.id, profile)
    }
  })
  const edit = (patch: Partial<typeof form>) => {
    setSaved(false)
    setForm({ ...form, ...patch })
  }
  const phoneInvalid = !validPhone(form.phone.trim())
  const unchanged =
    form.displayName.trim() === e.displayName &&
    form.department.trim() === currentDepartment &&
    form.phone.trim() === (e.phone ?? '')

  const badges = (
    <>
      {e.superadmin && <span className="badge badge-admin">{t('admin.employees.admin')}</span>}
      {e.platformAdmin && <span className="badge badge-admin">{t('admin.employees.platformAdmin')}</span>}
      {!active && <span className="badge">{t('admin.employees.disabled')}</span>}
    </>
  )
  const noticeEl = notice && <div className={`notice notice-${notice.tone}`}>{notice.text}</div>
  const profileSection = (
    <>
      <section className="employee-section" aria-labelledby="ep-profile">
        <h3 id="ep-profile">{t('admin.employees.profileSection')}</h3>
        <form
          onSubmit={(ev) => {
            ev.preventDefault()
            save.mutate(undefined, { onSuccess: () => setSaved(true) })
          }}
        >
          <TextField
            label={t('admin.employees.renameLabel')}
            value={form.displayName}
            maxLength={80}
            error={fieldError(save.error, 'displayName', t)}
            onChange={(ev) => edit({ displayName: ev.target.value })}
          />
          <PickField
            label={t('admin.employees.department')}
            value={form.department}
            options={departments}
            placeholder={t('admin.departments.none')}
            error={fieldError(save.error, 'department', t)}
            onChange={(department) => edit({ department })}
          />
          <TextField
            label={t('admin.employees.phone')}
            type="tel"
            inputMode="tel"
            value={form.phone}
            maxLength={PHONE_MAX}
            error={phoneInvalid ? t('profile.phoneInvalid') : fieldError(save.error, 'phone', t)}
            onChange={(ev) => edit({ phone: ev.target.value })}
          />
          <p className="field-hint">{t('admin.employees.profileHint')}</p>
          <ErrorNotice error={save.error} />
          <div className="employee-section-end">
            <span role="status" className="muted">
              {saved && t('admin.employees.saved')}
            </span>
            <Button
              type="submit"
              size="small"
              busy={save.isPending}
              disabled={unchanged || !form.displayName.trim() || phoneInvalid}
            >
              {t('admin.employees.save')}
            </Button>
          </div>
        </form>
      </section>
    </>
  )
  const signInSection = (
    <>
      <section className="employee-section" aria-labelledby="ep-sign-in">
        <h3 id="ep-sign-in">{t('admin.employees.signInSection')}</h3>
        <div className="employee-line">
          <div>
            <p className="name-wrap">{e.email}</p>
            <p className="field-hint">
              {t(guarded ? 'admin.employees.platformAdminHint' : 'admin.employees.signInEmail')}
            </p>
          </div>
          <Button variant="quiet" size="small" disabled={guarded} onClick={onChangeEmail}>
            {t('admin.employees.changeEmail')}
          </Button>
        </div>
        <div className="employee-line">
          <div>
            <p>{t('admin.employees.password')}</p>
            <p className="field-hint">
              {!active
                ? t('admin.employees.enableFirst')
                : e.passwordSet
                  ? t('admin.employees.passwordHint')
                  : t('admin.employees.tempPasswordHint')}
            </p>
          </div>
          <Button variant="quiet" size="small" disabled={!active} onClick={() => onAsk('link')}>
            {t(e.passwordSet ? 'admin.employees.sendLink' : 'admin.employees.resendLink')}
          </Button>
        </div>
      </section>
    </>
  )
  const accessSection = (
    <>
      <section className="employee-section" aria-labelledby="ep-access">
        <h3 id="ep-access">{t('admin.employees.accessSection')}</h3>
        <Switch
          label={t('admin.employees.admin')}
          hint={t(
            isMe
              ? 'admin.employees.adminSelfHint'
              : guarded && e.superadmin
                ? 'admin.employees.platformAdminHint'
                : 'admin.employees.adminHint',
          )}
          checked={e.superadmin}
          disabled={isMe || (!active && !e.superadmin) || (guarded && e.superadmin)}
          onChange={(on) => onAsk(on ? 'makeAdmin' : 'removeAdmin')}
        />
        {canGrantPlatformAdmin && (
          <Switch
            label={t('admin.employees.platformAdmin')}
            hint={t(isMe ? 'admin.employees.platformAdminSelfHint' : 'admin.employees.platformAdminSwitchHint')}
            checked={e.platformAdmin === true}
            disabled={isMe || (!active && e.platformAdmin !== true)}
            onChange={(on) => onAsk(on ? 'makePlatformAdmin' : 'removePlatformAdmin')}
          />
        )}
      </section>
    </>
  )
  const driveSection = (
    <>
      <DriveQuotaSection userId={e.id} />
    </>
  )
  const photoSection = (
    <>
      <section className="employee-section" aria-labelledby="ep-photo">
        <h3 id="ep-photo">{t('admin.employees.photoSection')}</h3>
        <div className="employee-line">
          <div className="admin-person">
            <Avatar name={e.displayName} seed={e.id} size={40} src={e.avatarUrl} />
            <p className="field-hint">{t(e.avatarUrl ? 'admin.employees.photoHint' : 'admin.employees.noPhoto')}</p>
          </div>
          <Button variant="quiet" size="small" disabled={!e.avatarUrl} onClick={() => onAsk('deleteAvatar')}>
            {t('admin.employees.deleteAvatar')}
          </Button>
        </div>
      </section>
    </>
  )
  const dangerSection = (
    <>
      {!isMe && !guarded && (
        <section className="employee-danger" aria-labelledby="ep-delete">
          <h3 id="ep-delete">{t('admin.employees.delete')}</h3>
          <p className="field-hint">{t('admin.employees.deleteHint')}</p>
          <Button variant="danger" size="small" onClick={() => onAsk('delete')}>
            {t('admin.employees.deleteButton', { name: e.displayName })}
          </Button>
        </section>
      )}
    </>
  )
  const sections = (
    <>
      {noticeEl}
      {profileSection}
      {signInSection}
      {accessSection}
      {driveSection}
      {photoSection}
      {dangerSection}
    </>
  )

  if (inline) {
    // 自己不能停用自己；超级管理员在这里也停用不了（恢复可以）
    const switchLocked = isMe || (active && e.platformAdmin === true)
    const state = !active ? 'disabled' : e.passwordSet ? 'active' : 'waiting'
    return (
      <section className="employee-panel is-inline" aria-labelledby="ep-name">
        <header className="employee-panel-head">
          <Avatar name={e.displayName} seed={e.id} size={64} src={e.avatarUrl} />
          <div className="employee-panel-who">
            <h2 id="ep-name" className="name-wrap">
              {e.displayName}
            </h2>
            <p className="employee-panel-sub">
              {e.email}
              {badges}
            </p>
          </div>
        </header>
        <dl className="employee-facts">
          <div className="employee-fact">
            <dt>{t('admin.employees.state')}</dt>
            <dd>
              <label className={`employee-switch employee-pill is-${state}`} title={guarded ? t('admin.employees.platformAdminHint') : undefined}>
                <input
                  type="checkbox"
                  role="switch"
                  className="switch"
                  checked={active}
                  disabled={switchLocked}
                  aria-label={t('admin.employees.activeSwitch')}
                  onChange={() => onToggleActive?.()}
                />
                <span className="employee-pill-text">{t(`admin.employees.pill_${state}`)}</span>
              </label>
            </dd>
          </div>
          <div className="employee-fact">
            <dt>{t('admin.employees.lastSignInColumn')}</dt>
            <dd className="employee-seen">
              {!e.passwordSet
                ? t('admin.employees.noPassword')
                : e.lastSignInAt === null
                  ? t('admin.employees.neverSignedIn')
                  : formatDateTime(e.lastSignInAt, i18n.language)}
            </dd>
          </div>
          <div className="employee-fact">
            <dt>{t('admin.employees.joined')}</dt>
            <dd>{formatDateTime(e.createdAt, i18n.language)}</dd>
          </div>
        </dl>
        {/* 面板宽时分两栏，各栏自己从上往下排：左边资料、头像，右边登录、权限、网盘空间（样式见 admin.css 的 .employee-sections） */}
        {noticeEl}
        <div className="employee-sections">
          <div className="employee-col">
            {profileSection}
            {photoSection}
          </div>
          <div className="employee-col">
            {signInSection}
            {accessSection}
            {driveSection}
          </div>
        </div>
        {dangerSection}
      </section>
    )
  }

  return (
    <Dialog open title={e.displayName} onClose={onClose} className="employee-panel">
      <p className="employee-panel-sub">
        {e.email}
        {badges}
      </p>
      <Button variant="quiet" size="small" className="employee-panel-close" onClick={onClose}>
        {t('common.close')}
      </Button>
      {sections}
    </Dialog>
  )
}
