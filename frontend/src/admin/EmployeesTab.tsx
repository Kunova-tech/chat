import { departmentLabels } from '../profile/details'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useSearchParams } from 'react-router'
import { useMe } from '../api/account'
import {
  deleteEmployee,
  deleteEmployeeAvatar,
  disable,
  signOutEmployee,
  enable,
  sendPasswordLink,
  setPlatformAdmin,
  setSuperadmin,
  useAdminAction,
  useDepartments,
  useEmployees,
  type Employee,
} from '../api/admin'
import { useStickerEditors } from '../api/stickers'
import { formatDateTime } from '../lib/format'
import { MoreIcon, PlusIcon, SearchIcon } from '../ui/icons'
import { PersonAvatar } from '../chat/PersonAvatar'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import { TextField } from '../ui/Field'
import { SelectMenu } from '../ui/SelectMenu'
import { AddEmployeeDialog } from './AddEmployeeDialog'
import { ChangeEmailDialog } from './ChangeEmailDialog'
import { EmployeePanel, type PanelAsk } from './EmployeePanel'

/** 要先问一下的操作：会改权限、发邮件、收回访问或删东西（改资料在面板里直接保存，改邮箱和添加员工有自己的弹窗） */
type Pending = { kind: PanelAsk | 'disable'; employee: Employee }

type Filter = 'all' | 'active' | 'waiting' | 'disabled' | 'admins' | 'stickers'
const FILTERS: Filter[] = ['all', 'active', 'waiting', 'disabled', 'admins', 'stickers']

/**
 * 管理后台的「员工」（2026-12 改版草图）：一张表，姓名、邮箱、部门小标签、状态小胶囊、上次登录、⋯（管理）。
 * 状态胶囊就是「启用」开关：点一下停用（先问）或恢复。别的编辑都在管理面板（EmployeePanel）里。
 * 上面能按名字、邮箱找人，按部门、状态筛。「添加员工」按钮在页面标题那一行（AdminPage），这里管弹窗。
 * split（电脑，2026-12 草图「管理 B」）：左边是名单（搜索、＋、全部 / 管理员 / 贴纸编辑 / 待设密码 / 已停用、部门），右边是选中那个人的管理面板，
 * 启用开关也在面板里；没选过时选名单第一个。地址里 ?state=waiting 打开时只看待设密码的人（左栏的提醒链到这里）
 */
export function EmployeesTab({
  adding,
  onAdding,
  split = false,
}: {
  adding: boolean
  onAdding: (open: boolean) => void
  split?: boolean
}) {
  const { t, i18n } = useTranslation()
  const [params] = useSearchParams()
  const askedState = FILTERS.find((f) => f === params.get('state')) ?? null
  const me = useMe().data!
  const employees = useEmployees()
  // 贴纸编辑（原来单独的「贴纸」分页，ADR-0032）：名单上能筛出来，开关在面板的「角色」里
  const stickerEditors = new Set(useStickerEditors().data ?? [])
  // 先把部门列表拉好，打开「添加员工」时下拉里马上有选项
  useDepartments()
  const [pending, setPending] = useState<Pending | null>(null)
  const [emailOf, setEmailOf] = useState<Employee | null>(null)
  // 部门页点了某人：?person=id 打开时先选他
  const [managingId, setManagingId] = useState<string | null>(params.get('person'))
  const [typed, setTyped] = useState('')
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>(askedState ?? 'all')
  const [dept, setDept] = useState('')
  // 已经在这一页时点了链接（左栏的「几人没设密码」、某个人）：照链接的来，之前搜的词、选的部门去掉，不然要看的人可能被筛掉了。
  // 看的是 key 不是地址：点的还是同一个链接也算（中间自己换过筛选）
  const { key } = useLocation()
  const [seenKey, setSeenKey] = useState(key)
  if (key !== seenKey) {
    setSeenKey(key)
    const person = params.get('person')
    if (askedState || person) {
      setFilter(askedState ?? 'all')
      setQuery('')
      setDept('')
      setManagingId(person)
    }
  }
  const [notice, setNotice] = useState<{ text: string; tone: 'ok' | 'error' } | null>(null)
  // 所有操作共用一个：同一时间只会有一个在跑，错误显示在弹窗里（没有弹窗时显示在列表上面）
  const act = useAdminAction((job: () => Promise<unknown>) => job())
  // 打开「添加员工」时收起上一条提示
  const [wasAdding, setWasAdding] = useState(adding)
  if (adding !== wasAdding) {
    setWasAdding(adding)
    if (adding) setNotice(null)
  }

  function ask(kind: Pending['kind'], employee: Employee) {
    act.reset()
    setNotice(null)
    setTyped('')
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
      case 'signOut':
        return run(
          () => signOutEmployee(e.id),
          () => setNotice({ text: t('admin.employees.signedOut', { name: e.displayName }), tone: 'ok' }),
        )
      case 'makeAdmin':
        return run(() => setSuperadmin(e.id, true))
      case 'removeAdmin':
        return run(() => setSuperadmin(e.id, false))
      case 'makePlatformAdmin':
        return run(() => setPlatformAdmin(e.id, true))
      case 'removePlatformAdmin':
        return run(() => setPlatformAdmin(e.id, false))
      case 'deleteAvatar':
        return run(() => deleteEmployeeAvatar(e.id))
      case 'delete':
        return run(
          () => deleteEmployee(e.id),
          () => {
            setManagingId(null)
            setNotice({ text: t('admin.employees.deleted', { name: e.displayName }), tone: 'ok' })
          },
        )
    }
  }

  const who = pending?.employee
  const name = who?.displayName ?? ''
  // 没设过密码的发设置链接（旧链接作废），设过的发重设链接（不清密码、不踢下线）
  const unset = who ? !who.passwordSet : false
  const titles: Record<Pending['kind'], string> = {
    link: t(unset ? 'admin.employees.resendLinkTitle' : 'admin.employees.sendLinkTitle', { name }),
    disable: t('admin.employees.disableTitle', { name }),
    signOut: t('admin.employees.signOutTitle', { name }),
    makeAdmin: t('admin.employees.makeAdminTitle', { name }),
    removeAdmin: t('admin.employees.removeAdminTitle', { name }),
    makePlatformAdmin: t('admin.employees.makePlatformAdminTitle', { name }),
    removePlatformAdmin: t('admin.employees.removePlatformAdminTitle', { name }),
    deleteAvatar: t('admin.employees.deleteAvatarTitle', { name }),
    delete: t('admin.employees.deleteTitle', { name }),
  }
  const confirmLabels: Record<Pending['kind'], string> = {
    link: t('admin.employees.sendLinkConfirm'),
    disable: t('admin.employees.disableConfirm'),
    signOut: t('admin.employees.signOutConfirm'),
    makeAdmin: t('admin.employees.makeAdminConfirm'),
    removeAdmin: t('admin.employees.removeAdminConfirm'),
    makePlatformAdmin: t('admin.employees.makePlatformAdminConfirm'),
    removePlatformAdmin: t('admin.employees.removePlatformAdminConfirm'),
    deleteAvatar: t('admin.employees.deleteAvatarConfirm'),
    delete: t('admin.employees.deleteConfirm'),
  }
  const dangerous = pending && ['disable', 'signOut', 'removeAdmin', 'removePlatformAdmin', 'deleteAvatar', 'delete'].includes(pending.kind)
  // 删除要先输入他的邮箱（不分大小写）
  const deleteBlocked = pending?.kind === 'delete' && typed.trim().toLowerCase() !== who?.email.toLowerCase()

  const signInState = (e: Employee) =>
    !e.passwordSet
      ? t('admin.employees.noPassword')
      : e.lastSignInAt === null
        ? t('admin.employees.neverSignedIn')
        : formatDateTime(e.lastSignInAt, i18n.language) // 列名已经是「上次登录」，这里只写时间

  const q = query.trim().toLowerCase()
  // 他在的所有部门都写；按部门筛时在哪个部门都算
  const deptsOf = (e: Employee) => departmentLabels(e, i18n.language)
  const deptOf = (e: Employee) => deptsOf(e).join(t('chat.nameSeparator'))
  const stateOf = (e: Employee): Exclude<Filter, 'all' | 'admins' | 'stickers'> =>
    e.status !== 'active' ? 'disabled' : e.passwordSet ? 'active' : 'waiting'
  const isAdmin = (e: Employee) => e.superadmin || e.platformAdmin === true
  const matches = (e: Employee, f: Filter) =>
    f === 'all' || (f === 'admins' ? isAdmin(e) : f === 'stickers' ? stickerEditors.has(e.id) : stateOf(e) === f)
  const shown = (employees.data ?? []).filter(
    (e) =>
      matches(e, filter) &&
      (!dept || deptsOf(e).includes(dept)) &&
      (!q || e.displayName.toLowerCase().includes(q) || e.email.toLowerCase().includes(q)),
  )
  const filters: Filter[] = ['all', 'active', 'waiting', 'disabled']
  // 面板跟着列表走：保存、改邮箱以后列表重新拉，面板里就是新的。名单加详情时总有一个人选着（选的人被筛掉了就看第一个）
  const managing = split
    ? (shown.find((e) => e.id === managingId) ?? shown[0] ?? null)
    : (employees.data?.find((e) => e.id === managingId) ?? null)
  const toggleActive = (e: Employee) => {
    if (e.status === 'active') return ask('disable', e)
    act.reset()
    setNotice(null)
    run(() => enable(e.id))
  }
  const depts = [...new Set((employees.data ?? []).flatMap(deptsOf))].sort((a, b) => a.localeCompare(b, i18n.language))

  const dialogs = (
    <>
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
              disabled={deleteBlocked}
              onClick={confirm}
            >
              {pending ? confirmLabels[pending.kind] : ''}
            </Button>
          </>
        }
      >
        {pending?.kind === 'link' && (
          <p className="dialog-text">
            {t(unset ? 'admin.employees.resendLinkBody' : 'admin.employees.sendLinkBody', { email: who?.email })}
          </p>
        )}
        {pending?.kind === 'disable' && <p className="dialog-text">{t('admin.employees.disableBody')}</p>}
        {pending?.kind === 'signOut' && <p className="dialog-text">{t('admin.employees.signOutBody')}</p>}
        {pending?.kind === 'makeAdmin' && <p className="dialog-text">{t('admin.employees.makeAdminBody')}</p>}
        {pending?.kind === 'removeAdmin' && <p className="dialog-text">{t('admin.employees.removeAdminBody')}</p>}
        {pending?.kind === 'makePlatformAdmin' && (
          <p className="dialog-text">{t('admin.employees.makePlatformAdminBody')}</p>
        )}
        {pending?.kind === 'removePlatformAdmin' && (
          <p className="dialog-text">{t('admin.employees.removePlatformAdminBody')}</p>
        )}
        {pending?.kind === 'deleteAvatar' && <p className="dialog-text">{t('admin.employees.deleteAvatarBody')}</p>}
        {pending?.kind === 'delete' && (
          <>
            <p className="dialog-text">{t('admin.employees.deleteBody')}</p>
            <ul className="dialog-list">
              <li>{t('admin.employees.deleteSignIn')}</li>
              <li>{t('admin.employees.deleteTeams')}</li>
              <li>{t('admin.employees.deleteMessages')}</li>
            </ul>
            <TextField
              label={t('admin.employees.deleteType', { email: who?.email })}
              value={typed}
              autoComplete="off"
              onChange={(ev) => setTyped(ev.target.value)}
            />
          </>
        )}
        <ErrorNotice error={act.error} />
      </Dialog>

      <AddEmployeeDialog
        open={adding}
        onClose={() => onAdding(false)}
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
    </>
  )

  if (split) {
    const chips: Filter[] = ['all', 'admins', 'stickers', 'waiting', 'disabled']
    const countOf = (f: Filter) => (employees.data ?? []).filter((e) => matches(e, f)).length
    return (
      <div className="employee-split">
        <section className="employee-list-pane" aria-label={t('admin.employees.listLabel')}>
          <div className="employee-list-tools">
            <span className="employee-search-box">
              <SearchIcon width={16} height={16} aria-hidden="true" />
              <input
                type="search"
                className="input employee-search"
                value={query}
                placeholder={t('admin.employees.search')}
                aria-label={t('admin.employees.search')}
                onChange={(e) => setQuery(e.target.value)}
              />
            </span>
            <Button className="employee-add" aria-label={t('admin.employees.add')} title={t('admin.employees.add')} onClick={() => onAdding(true)}>
              <PlusIcon width={17} height={17} />
            </Button>
          </div>
          <div className="employee-chips" role="group" aria-label={t('admin.employees.state')}>
            {chips.map((f) => {
              const n = countOf(f)
              // 贴纸编辑、待设密码、已停用：没有人就不显示（正在看的除外）
              if ((f === 'stickers' || f === 'waiting' || f === 'disabled') && n === 0 && filter !== f) return null
              return (
                <button key={f} type="button" className="employee-chip" aria-pressed={filter === f} onClick={() => setFilter(f)}>
                  {t(`admin.employees.filter_${f}`)}
                  <span className="employee-chip-count">{n}</span>
                </button>
              )
            })}
            {depts.length > 0 && (
              <SelectMenu
                className={`employee-filter employee-dept-filter${dept ? ' is-set' : ''}`}
                label={t('admin.employees.department')}
                value={dept}
                onChange={setDept}
                options={[{ value: '', label: t('admin.employees.deptAll') }, ...depts.map((d) => ({ value: d, label: d }))]}
              />
            )}
          </div>
          <div role="status">{notice && <div className={`notice notice-${notice.tone}`}>{notice.text}</div>}</div>
          {!pending && <ErrorNotice error={act.error} />}
          <ErrorNotice error={employees.error} />
          {employees.isPending && <p className="empty">{t('common.loading')}</p>}
          {employees.data?.length === 0 && <p className="empty">{t('admin.employees.empty')}</p>}
          {employees.data && employees.data.length > 0 && shown.length === 0 && (
            <p className="empty">{t('admin.employees.noMatch')}</p>
          )}
          <ul className="employee-list">
            {shown.map((e) => {
              const state = stateOf(e)
              const sub = deptOf(e)
              const role = e.platformAdmin ? 'platform' : e.superadmin ? 'admin' : null
              return (
                <li key={e.id}>
                  <button
                    type="button"
                    className={`employee-item${state === 'disabled' ? ' is-disabled' : ''}`}
                    aria-current={managing?.id === e.id ? 'true' : undefined}
                    onClick={() => {
                      act.reset()
                      setNotice(null)
                      setManagingId(e.id)
                    }}
                  >
                    <PersonAvatar name={e.displayName} userId={e.id} size={36} src={e.avatarUrl} active={e.status === 'active'} />
                    <span className="employee-item-text">
                      <span className="employee-item-name">
                        <span className="admin-name-text name-clip">{e.displayName}</span>
                        {e.id === me.id && <span className="muted">{t('common.you')}</span>}
                      </span>
                      {sub && <span className="employee-item-sub name-clip">{sub}</span>}
                    </span>
                    {state !== 'active' && <span className={`employee-tag is-${state}`}>{t(`admin.employees.pill_${state}`)}</span>}
                    {role && (
                      <span className={`employee-role-chip is-${role}`} title={t(role === 'platform' ? 'admin.employees.platformAdmin' : 'admin.employees.admin')}>
                        {t(role === 'platform' ? 'admin.employees.roleShortPlatform' : 'admin.employees.roleShortAdmin')}
                      </span>
                    )}
                  </button>
                </li>
              )
            })}
          </ul>
        </section>
        <div className="employee-detail-pane">
          {managing ? (
            <EmployeePanel
              key={managing.id}
              inline
              employee={managing}
              isMe={managing.id === me.id}
              canGrantPlatformAdmin={me.platformAdmin === true}
              onClose={() => setManagingId(null)}
              onAsk={(kind) => ask(kind, managing)}
              onChangeEmail={() => {
                setNotice(null)
                setEmailOf(managing)
              }}
              onToggleActive={() => toggleActive(managing)}
              notice={null}
            />
          ) : (
            <p className="employee-detail-empty">{t('admin.employees.pickOne')}</p>
          )}
        </div>
        {dialogs}
      </div>
    )
  }

  return (
    <div>
      <div className="admin-toolbar employee-toolbar">
        <span className="employee-search-box">
          <SearchIcon width={16} height={16} aria-hidden="true" />
          <input
            type="search"
            className="input employee-search"
            value={query}
            placeholder={t('admin.employees.search')}
            aria-label={t('admin.employees.search')}
            onChange={(e) => setQuery(e.target.value)}
          />
        </span>
        {/* 「部门：全部」「状态：全部」两个下拉：用自己的下拉菜单，跟着深色、浅色主题（原生的在深色下是灰底） */}
        <SelectMenu
          className="employee-filter"
          label={t('admin.employees.department')}
          value={dept}
          onChange={setDept}
          options={[{ value: '', label: t('admin.employees.deptAll') }, ...depts.map((d) => ({ value: d, label: d }))]}
        />
        <SelectMenu
          className="employee-filter"
          label={t('admin.employees.state')}
          value={filter}
          onChange={setFilter}
          options={filters.map((f) => ({
            value: f,
            label: f === 'all' ? t('admin.employees.stateAll') : t(`admin.employees.filter_${f}`),
          }))}
        />
      </div>
      <div role="status">
        {notice && <div className={`notice notice-${notice.tone}`}>{notice.text}</div>}
      </div>
      {!pending && !managing && <ErrorNotice error={act.error} />}
      <ErrorNotice error={employees.error} />
      {employees.isPending && <p className="empty">{t('common.loading')}</p>}
      {employees.data?.length === 0 && <p className="empty">{t('admin.employees.empty')}</p>}
      {employees.data && employees.data.length > 0 && shown.length === 0 && (
        <p className="empty">{t('admin.employees.noMatch')}</p>
      )}

      {shown.length > 0 && (
        <div className="admin-table-scroll">
          <table className="rows admin-table employees-table">
            <thead>
              <tr>
                <th scope="col">{t('admin.employees.nameColumn')}</th>
                <th scope="col">{t('admin.employees.emailColumn')}</th>
                <th scope="col">{t('admin.employees.department')}</th>
                <th scope="col">{t('admin.employees.state')}</th>
                <th scope="col">{t('admin.employees.lastSignInColumn')}</th>
                <th scope="col">
                  <span className="visually-hidden">{t('common.actions')}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.map((e) => {
                const isMe = e.id === me.id
                const active = e.status === 'active'
                const nameId = `employee-${e.id}`
                return (
                  <tr key={e.id} className={active ? undefined : 'is-disabled'}>
                    <td data-label={t('admin.employees.name')}>
                      <div className="admin-person">
                        <PersonAvatar name={e.displayName} userId={e.id} size={30} src={e.avatarUrl} active={e.status === 'active'} />
                        <p className="admin-name name-wrap" id={nameId}>
                          <span className="admin-name-text" title={e.displayName}>
                            {e.displayName}
                          </span>
                          {isMe && <span className="muted">{t('common.you')}</span>}
                          {e.superadmin && <span className="badge badge-admin">{t('admin.employees.admin')}</span>}
                          {e.platformAdmin && <span className="badge badge-admin">{t('admin.employees.platformAdmin')}</span>}
                        </p>
                      </div>
                    </td>
                    <td className="admin-meta employee-email" data-label={t('admin.employees.emailColumn')}>
                      <span className="name-clip" title={e.email}>
                        {e.email}
                      </span>
                    </td>
                    <td className="employee-dept">
                      {deptOf(e) && (
                        <span className="member-dept-tag" title={deptOf(e)}>
                          {deptOf(e)}
                        </span>
                      )}
                    </td>
                    <td className="employee-state">
                      {/* 状态小胶囊就是「启用」开关：停用要先问，启用马上生效；自己不能停用自己，超级管理员也不能在这里停用 */}
                      <label
                        className={`employee-switch employee-pill is-${stateOf(e)}`}
                        title={
                          e.platformAdmin
                            ? t('admin.employees.platformAdminHint')
                            : isMe
                              ? undefined
                              : t(active ? 'admin.employees.pillDisable' : 'admin.employees.pillEnable')
                        }
                      >
                        <input
                          type="checkbox"
                          role="switch"
                          className="switch"
                          checked={active}
                          disabled={isMe || (active && e.platformAdmin === true)}
                          aria-describedby={nameId}
                          aria-label={t('admin.employees.activeSwitch')}
                          onChange={() => toggleActive(e)}
                        />
                        <span className="employee-pill-text">
                          {t(`admin.employees.pill_${stateOf(e)}`)}
                        </span>
                      </label>
                    </td>
                    <td className="muted employee-seen">{signInState(e)}</td>
                    <td className="employee-manage">
                      <button
                        type="button"
                        className="icon-button"
                        aria-label={t('admin.employees.manage')}
                        title={t('admin.employees.manage')}
                        aria-describedby={nameId}
                        onClick={() => {
                          act.reset()
                          setNotice(null)
                          setManagingId(e.id)
                        }}
                      >
                        <MoreIcon />
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {managing && (
        <EmployeePanel
          key={managing.id}
          employee={managing}
          isMe={managing.id === me.id}
          canGrantPlatformAdmin={me.platformAdmin === true}
          onClose={() => setManagingId(null)}
          onAsk={(kind) => ask(kind, managing)}
          onChangeEmail={() => {
            setNotice(null)
            setEmailOf(managing)
          }}
          notice={notice}
        />
      )}

      {dialogs}
    </div>
  )
}
