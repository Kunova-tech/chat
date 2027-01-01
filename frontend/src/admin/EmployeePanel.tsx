import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { editEmployeeProfile, employeesKey, renameEmployee, useAdminAction, useDepartments, type Employee } from '../api/admin'
import { useOpenChat } from '../api/chats'
import { conversationPath } from '../api/conversations'
import { fieldError } from '../lib/errors'
import { PHONE_MAX, validPhone } from '../profile/details'
import { PersonAvatar } from '../chat/PersonAvatar'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import { TextField } from '../ui/Field'
import { Switch } from '../ui/Switch'
import { ChatIcon, LockIcon, LogOutIcon, MailIcon } from '../ui/icons'
import { allDepartments, departmentLabel } from '../profile/details'
import { formatDateTime } from '../lib/format'
import { useAios } from '../api/aios'
import { DepartmentsField } from './DepartmentsField'
import { DriveQuotaSection } from './DriveQuotaSection'
import { EmployeeActivity } from './EmployeeActivity'
import { StickerEditorSwitch } from './StickerEditorSwitch'

/** 面板里要先问一下的操作，由员工页弹确认框 */
export type PanelAsk =
  | 'link'
  | 'makeAdmin'
  | 'removeAdmin'
  | 'makePlatformAdmin'
  | 'removePlatformAdmin'
  | 'deleteAvatar'
  | 'signOut'
  | 'delete'

type Field = 'displayName' | 'department' | 'phone'

const joinIds = (ids: string[]) => ids.join(',')
const splitIds = (text: string) => text.split(',').filter(Boolean)

/**
 * 「管理」面板：一个员工的所有编辑都在这里（启用、停用在列表上）。
 * 资料（名字、部门、电话）一起保存；部门从现有的里选，可以选几个（DepartmentsField）；改邮箱、发链接、管理员、删照片、删除员工各自弹确认框。
 * 电脑上从右边滑出，手机上整屏。换人时用 key 重新挂载，表单从他现在的资料开始；
 * 没在改的格子跟着最新的资料走（别的管理员刚改了也不会拿旧的盖回去）。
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
  const departments = useDepartments().data ?? []
  const followsAios = !!useAios().data?.link
  // 部门在表单里是选的部门 id 连成一串，第一个是主部门
  const mine = allDepartments(e)
  const latest: Record<Field, string> = { displayName: e.displayName, department: joinIds(mine.map((d) => d.id)), phone: e.phone ?? '' }
  const departmentNames = (text: string) =>
    splitIds(text)
      .map((id) => departmentLabel([...departments, ...mine].find((d) => d.id === id), i18n.language))
      .join(t('chat.nameSeparator'))
  // 正在改的格子：写了什么、开始改时是什么
  const [draft, setDraft] = useState<Partial<Record<Field, { text: string; base: string }>>>({})
  const form: Record<Field, string> = {
    displayName: draft.displayName?.text ?? latest.displayName,
    department: draft.department?.text ?? latest.department,
    phone: draft.phone?.text ?? latest.phone,
  }
  const [saved, setSaved] = useState(false)
  const client = useQueryClient()
  // 存好了先写进名单的缓存：重新拉名单失败时也不会还是旧的
  const keep = (next: Employee | undefined) =>
    client.setQueryData<Employee[]>(employeesKey, (list) => list?.map((x) => (x.id === e.id ? { ...x, ...next } : x)))
  // 名字和资料卡是两个接口：只交改了的那个
  const save = useAdminAction(async (next: Record<Field, string>) => {
    const name = next.displayName.trim()
    const phone = next.phone.trim()
    if (name !== latest.displayName) keep(await renameEmployee(e.id, name))
    if (next.department !== latest.department || phone !== latest.phone) {
      keep(await editEmployeeProfile(e.id, { departmentIds: splitIds(next.department), phone }))
    }
  })
  /** 存好了：交上去的格子不算在改了；存的时候又接着打的字留着 */
  const settle = (sent: Record<Field, string>) => {
    setSaved(true)
    setDraft((now) => {
      const rest: typeof now = {}
      for (const f of Object.keys(now) as Field[]) {
        if (now[f]!.text !== sent[f]) rest[f] = { text: now[f]!.text, base: sent[f].trim() }
      }
      return rest
    })
  }
  const edit = (f: Field, text: string) => {
    setSaved(false)
    setDraft((now) => {
      const next = { ...now }
      // 改回和现在一样：不算在改了
      if (text === latest[f]) delete next[f]
      else next[f] = { text, base: now[f]?.base ?? latest[f] }
      return next
    })
  }
  const phoneInvalid = !validPhone(form.phone.trim())
  const changed = (f: Field) => form[f].trim() !== latest[f]
  const unchanged = !changed('displayName') && !changed('department') && !changed('phone')
  // 改到一半，别人先改了同一格：说一声，不悄悄盖掉
  const labels: Record<Field, string> = {
    displayName: t('admin.employees.renameLabel'),
    department: t('admin.employees.department'),
    phone: t('admin.employees.phone'),
  }
  const meanwhile = (Object.keys(labels) as Field[]).filter((f) => draft[f] && draft[f].base !== latest[f] && changed(f))

  const badges = (
    <>
      {e.superadmin && <span className="badge badge-admin">{t('admin.employees.admin')}</span>}
      {e.platformAdmin && <span className="badge badge-admin">{t('admin.employees.platformAdmin')}</span>}
      {!active && <span className="badge">{t('admin.employees.disabled')}</span>}
    </>
  )
  const navigate = useNavigate()
  const openChat = useOpenChat()
  const message = () => openChat.mutate([e.id], { onSuccess: (c) => navigate(conversationPath(c)) })
  const noticeEl = notice && <div className={`notice notice-${notice.tone}`}>{notice.text}</div>
  const profileSection = (
    <>
      <section className="employee-section" aria-labelledby="ep-profile">
        <h3 id="ep-profile">{t('admin.employees.profileSection')}</h3>
        <form
          className="employee-profile-form"
          onSubmit={(ev) => {
            ev.preventDefault()
            save.mutate(form, { onSuccess: () => settle(form) })
          }}
        >
          <TextField
            label={t('admin.employees.renameLabel')}
            value={form.displayName}
            maxLength={80}
            error={fieldError(save.error, 'displayName', t)}
            onChange={(ev) => edit('displayName', ev.target.value)}
          />
          <DepartmentsField
            label={t('admin.employees.department')}
            value={splitIds(form.department)}
            departments={[...departments, ...mine]}
            // AIOS 已经删了的部门不再给选（ADR-0042）
            options={departments.filter((d) => !d.aiosGone)}
            hint={followsAios ? t('admin.aios.employeeHint') : undefined}
            error={fieldError(save.error, 'departmentIds', t)}
            onChange={(ids) => edit('department', joinIds(ids))}
          />
          <TextField
            label={t('admin.employees.phone')}
            type="tel"
            inputMode="tel"
            value={form.phone}
            maxLength={PHONE_MAX}
            error={phoneInvalid ? t('profile.phoneInvalid') : fieldError(save.error, 'phone', t)}
            onChange={(ev) => edit('phone', ev.target.value)}
          />
          {inline && (
            <div className="field employee-photo-field">
              <span className="field-label">{t('admin.employees.photoSection')}</span>
              <div className="employee-photo-line">
                <PersonAvatar name={e.displayName} userId={e.id} size={36} src={e.avatarUrl} active={e.status === 'active'} />
                <span className="field-hint">{t(e.avatarUrl ? 'admin.employees.photoHint' : 'admin.employees.noPhoto')}</span>
                <Button variant="quiet" size="small" disabled={!e.avatarUrl} onClick={() => onAsk('deleteAvatar')}>
                  {t('admin.employees.deleteAvatar')}
                </Button>
              </div>
            </div>
          )}
          <p className="field-hint employee-profile-hint">{t('admin.employees.profileHint')}</p>
          {meanwhile.length > 0 && !save.isPending && (
            <p className="field-hint" role="status">
              {t('admin.employees.changedMeanwhile', {
                list: meanwhile
                  .map((f) => t('admin.employees.changedField', { field: labels[f], value: (f === 'department' ? departmentNames(latest[f]) : latest[f]) || t('admin.employees.emptyValue') }))
                  .join(t('chat.nameSeparator')),
              })}
            </p>
          )}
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
        <StickerEditorSwitch employee={e} />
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
            <PersonAvatar name={e.displayName} userId={e.id} size={40} src={e.avatarUrl} active={e.status === 'active'} />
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
    // 角色：成员 / 管理员 二选一（超级管理员是另一个开关，和管理员各管各的）
    const roleLocked = isMe || (guarded && e.superadmin)
    const roleHint = isMe
      ? 'admin.employees.adminSelfHint'
      : guarded && e.superadmin
        ? 'admin.employees.platformAdminHint'
        : 'admin.employees.adminHint'
    const roleSection = (
      <section className="employee-section" aria-labelledby="ep-role">
        <h3 id="ep-role" className="employee-card-title">
          {t('admin.employees.roleSection')}
          {roleLocked && (
            <span className="employee-locked">
              <LockIcon />
              {t('admin.employees.locked')}
            </span>
          )}
        </h3>
        <div className="segmented employee-role" role="radiogroup" aria-labelledby="ep-role">
          {(['member', 'admin'] as const).map((role) => (
            <label key={role}>
              <input
                type="radio"
                name={`ep-role-${e.id}`}
                checked={(role === 'admin') === e.superadmin}
                disabled={roleLocked || (!active && role === 'admin' && !e.superadmin)}
                onChange={() => onAsk(role === 'admin' ? 'makeAdmin' : 'removeAdmin')}
              />
              {t(role === 'admin' ? 'admin.employees.admin' : 'admin.employees.member')}
            </label>
          ))}
        </div>
        <p className="field-hint">{t(roleHint)}</p>
        {canGrantPlatformAdmin && (
          <Switch
            label={t('admin.employees.platformAdmin')}
            hint={t(isMe ? 'admin.employees.platformAdminSelfHint' : 'admin.employees.platformAdminSwitchHint')}
            checked={e.platformAdmin === true}
            disabled={isMe || (!active && e.platformAdmin !== true)}
            onChange={(on) => onAsk(on ? 'makePlatformAdmin' : 'removePlatformAdmin')}
          />
        )}
        <StickerEditorSwitch employee={e} />
      </section>
    )
    return (
      <section className="employee-panel is-inline" aria-labelledby="ep-name">
        {/* 面板宽时分两栏：左边名字和资料、角色、网盘空间、删除；右边从最上面开始放快捷操作和登录（样式见 admin.css 的 .employee-layout） */}
        <div className="employee-layout">
          <div className="employee-main">
            <header className="employee-panel-head">
              <PersonAvatar name={e.displayName} userId={e.id} size={84} src={e.avatarUrl} active={e.status === 'active'} />
              <div className="employee-panel-who">
                <h2 id="ep-name" className="name-wrap">
                  {e.displayName}
                </h2>
                <div className="employee-panel-sub">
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
                  {e.superadmin && <span className="badge badge-admin">{t('admin.employees.admin')}</span>}
                  {e.platformAdmin && <span className="badge badge-admin">{t('admin.employees.platformAdmin')}</span>}
                  <span className="name-wrap">{e.email}</span>
                </div>
              </div>
            </header>
            {noticeEl}
            {profileSection}
            {roleSection}
            {driveSection}
            {dangerSection}
          </div>
          <aside className="employee-side" aria-label={t('admin.employees.quickActions')}>
            <h3 className="employee-side-title">{t('admin.employees.quickActions')}</h3>
            <div className="employee-quick">
              <button type="button" className="employee-quick-btn" disabled={isMe || !active || openChat.isPending} onClick={message}>
                <ChatIcon />
                {t('admin.employees.message')}
              </button>
              <button type="button" className="employee-quick-btn" disabled={!active} onClick={() => onAsk('link')}>
                <LockIcon />
                {t(e.passwordSet ? 'admin.employees.resetPassword' : 'admin.employees.resendLink')}
              </button>
              <button
                type="button"
                className="employee-quick-btn"
                disabled={guarded}
                title={guarded ? t('admin.employees.platformAdminHint') : undefined}
                onClick={onChangeEmail}
              >
                <MailIcon />
                {t('admin.employees.changeEmail')}
              </button>
              <button
                type="button"
                className="employee-quick-btn"
                disabled={isMe || guarded}
                title={guarded ? t('admin.employees.platformAdminHint') : undefined}
                onClick={() => onAsk('signOut')}
              >
                <LogOutIcon />
                {t('admin.employees.signOut')}
              </button>
            </div>
            <ErrorNotice error={openChat.error} />
            <h3 className="employee-side-title">{t('admin.employees.signInSection')}</h3>
            {/* 一行：上次登录 · 加入时间（像草图的 Last … · Joined …） */}
            <p className="employee-side-when">
              <span>{t('admin.employees.lastSignInColumn')}</span>{' '}
              <strong>
                {!e.passwordSet
                  ? t('admin.employees.noPassword')
                  : e.lastSignInAt === null
                    ? t('admin.employees.neverSignedIn')
                    : formatDateTime(e.lastSignInAt, i18n.language)}
              </strong>
              <span aria-hidden="true"> · </span>
              <span>{t('admin.employees.joined')}</span> <strong>{formatDateTime(e.createdAt, i18n.language)}</strong>
            </p>
            <dl className="employee-side-facts">
              <div>
                <dt>{t('admin.employees.signInEmail')}</dt>
                <dd className="name-wrap">{e.email}</dd>
              </div>
              <div>
                <dt>{t('admin.employees.password')}</dt>
                <dd>
                  {!active
                    ? t('admin.employees.enableFirst')
                    : e.passwordSet
                      ? t('admin.employees.passwordSet')
                      : t('admin.employees.tempPasswordHint')}
                </dd>
              </div>
            </dl>
            <EmployeeActivity employee={e} />
          </aside>
        </div>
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
