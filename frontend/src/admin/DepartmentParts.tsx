import { useState, type CSSProperties } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import {
  linkDepartmentChannel,
  setDailyReport,
  moveToDepartment,
  useDepartmentChannels,
  updateDepartment,
  useAdminAction,
  type DepartmentChannelLink,
  type DepartmentChannelOption,
  type DepartmentRow,
  type Employee,
} from '../api/admin'
import { EmojiPanel } from '../chat/EmojiPanel'
import { Emoji } from '../chat/EmojiImg'
import { avatarHue } from '../lib/format'
import { departmentLabel } from '../profile/details'
import { otherName } from './departments'
import { Avatar } from '../ui/Avatar'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import {
  ArrowRightIcon,
  BuildingIcon,
  CheckIcon,
  ChevronDownIcon,
  ClockIcon,
  HashIcon,
  PencilIcon,
  PlusIcon,
  SearchIcon,
  SmileIcon,
} from '../ui/icons'
import { SelectMenu } from '../ui/SelectMenu'
import { Switch } from '../ui/Switch'

/*
 * 「部门」页（电脑上名单加详情）的小零件，照设计系统里的部门页画（2026-12）：
 * 部门图标、右边的详情（大图标、部门频道、成员）、选图标、加人
 */

/** 部门图标：有表情画表情，没有画一栋楼；底色按部门 id 取一个色相，和头像一样 */
export function DepartmentIcon({ department, big = false }: { department: DepartmentRow; big?: boolean }) {
  const size = big ? 30 : 18
  return (
    <span
      className={big ? 'department-icon is-big' : 'department-icon'}
      style={{ ['--hue' as string]: avatarHue(department.id) } as CSSProperties}
      aria-hidden="true"
    >
      {department.icon ? <Emoji emoji={department.icon} /> : <BuildingIcon width={size} height={size} />}
    </span>
  )
}

/** 选部门图标：表情面板，加一个「不要图标」。选了马上存 */
export function DepartmentIconDialog({ department, onClose }: { department: DepartmentRow; onClose: () => void }) {
  const { t } = useTranslation()
  const save = useAdminAction((icon: string) =>
    updateDepartment(department.id, { nameZh: department.nameZh ?? '', nameEn: department.nameEn ?? '', icon }),
  )
  const pick = (icon: string) => save.mutate(icon, { onSuccess: onClose })
  return (
    <Dialog open title={t('admin.departments.iconPick')} onClose={onClose}>
      <div className="topic-icon-panel">
        <EmojiPanel focusSearch isPressed={(e) => e === department.icon} onPick={pick} />
      </div>
      <ErrorNotice error={save.error} />
      {department.icon && (
        <div className="dialog-actions">
          <Button variant="quiet" busy={save.isPending} onClick={() => pick('')}>
            {t('admin.departments.iconClear')}
          </Button>
        </div>
      )}
    </Dialog>
  )
}

/**
 * 右边的详情：顶上大图标（点了换图标）、名字、修改和删除；两张数字卡（人数、负责人）；
 * 「名称」卡片（两种界面各显示什么）；「成员」卡片（设负责人、移到别的部门、加人）
 */
export function DepartmentDetail({
  department: d,
  departments,
  members,
  employees,
  onEdit,
  onDelete,
}: {
  department: DepartmentRow
  departments: DepartmentRow[]
  members: Employee[]
  employees: Employee[]
  onEdit: () => void
  onDelete: () => void
}) {
  const { t, i18n } = useTranslation()
  const lang = i18n.language
  const [picking, setPicking] = useState(false)
  const [adding, setAdding] = useState(false)
  const move = useAdminAction(({ to, userId }: { to: string; userId: string }) => moveToDepartment(to, [userId]))
  const name = departmentLabel(d, lang)
  const other = otherName(d, lang)
  const elsewhere = departments
    .filter((x) => x.id !== d.id)
    .map((x) => ({ value: x.id, label: departmentLabel(x, lang) }))
    .sort((a, b) => a.label.localeCompare(b.label, lang))
  const sorted = [...members].sort((a, b) => a.displayName.localeCompare(b.displayName, lang))

  return (
    <section className="dept-detail" aria-labelledby="dp-name">
      <header className="dept-head">
        <button
          type="button"
          className="dept-icon-button"
          aria-label={d.icon ? t('admin.departments.iconChange') : t('admin.departments.iconPick')}
          title={d.icon ? t('admin.departments.iconChange') : t('admin.departments.iconPick')}
          onClick={() => setPicking(true)}
        >
          <DepartmentIcon department={d} big />
          <span className="manage-tile-badge" aria-hidden="true">
            <SmileIcon width={13} height={13} />
          </span>
        </button>
        <div className="dept-head-text">
          <h2 id="dp-name" className="name-wrap">
            {name}
          </h2>
          <p>{[other, t('admin.departments.people', { count: d.memberCount })].filter(Boolean).join(' · ')}</p>
        </div>
        <div className="department-actions">
          <Button variant="quiet" onClick={onEdit}>
            <PencilIcon width={16} height={16} aria-hidden="true" />
            {t('admin.departments.edit')}
          </Button>
          <Button
            variant="quiet"
            className="dept-delete"
            disabled={d.memberCount > 0}
            title={d.memberCount > 0 ? t('admin.departments.inUse') : undefined}
            onClick={onDelete}
          >
            {t('admin.departments.delete')}
          </Button>
        </div>
      </header>

      <DepartmentChannel department={d} />

      <section className="dept-card" aria-labelledby="dp-members">
        <div className="dept-card-head">
          <h3 id="dp-members">{t('admin.departments.people')}</h3>
          <Button variant="quiet" size="small" onClick={() => setAdding(true)}>
            <PlusIcon width={15} height={15} aria-hidden="true" />
            {t('admin.departments.addPeople')}
          </Button>
        </div>
        <ErrorNotice error={move.error} />
        {sorted.length === 0 ? (
          <p className="dept-hint">{t('admin.departments.noMembers')}</p>
        ) : (
          <ul className="dept-members">
            {sorted.map((e) => (
              <li key={e.id} className="dept-member">
                <Avatar name={e.displayName} seed={e.id} size={40} src={e.avatarUrl} />
                <span className="dept-member-text">
                  <span className="dept-member-name">
                    <Link to={`/admin?person=${e.id}`} replace className="name-clip">
                      {e.displayName}
                    </Link>
                  </span>
                  <span className="dept-sub name-clip">{e.email}</span>
                </span>
                {elsewhere.length > 0 && (
                  // 一个小按钮「移到 ›」，点开是别的部门；移的时候按钮转圈
                  <SelectMenu
                    className="dept-move"
                    value=""
                    label={t('admin.departments.moveToLabel', { name: e.displayName })}
                    options={elsewhere}
                    onChange={(to) => to && move.mutate({ to, userId: e.id })}
                    disabled={move.isPending && move.variables?.userId === e.id}
                    trigger={
                      <>
                        <ArrowRightIcon width={14} height={14} aria-hidden="true" />
                        {t('admin.departments.moveTo')}
                        <ChevronDownIcon width={13} height={13} aria-hidden="true" className="dept-move-chevron" />
                      </>
                    }
                  />
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {picking && <DepartmentIconDialog department={d} onClose={() => setPicking(false)} />}
      {adding && (
        <AddPeopleDialog department={d} departments={departments} employees={employees} onClose={() => setAdding(false)} />
      )}
    </section>
  )
}

/**
 * 部门频道：一行，左边说明，右边是连着的频道和「换频道」菜单（没连是「选频道」）。
 * 选了新频道而部门里有人：先问一句（这些人会加进频道和团队），再连；连好写「加进了 N 人」
 */
function DepartmentChannel({ department: d }: { department: DepartmentRow }) {
  const { t, i18n } = useTranslation()
  const lang = i18n.language
  const channels = useDepartmentChannels()
  const link = useAdminAction((channelId: string | null) => linkDepartmentChannel(d.id, channelId))
  const daily = useAdminAction((on: boolean) => setDailyReport(d.id, on))
  const [asking, setAsking] = useState<DepartmentChannelOption | null>(null)
  const current: DepartmentChannelLink | undefined = channels.data?.links.find((l) => l.departmentId === d.id)
  const options = channels.data?.options ?? []
  const name = departmentLabel(d, lang)
  const kind = (o: { isDefault: boolean }) => (o.isDefault ? t('admin.departments.channelDefault') : t('admin.departments.channelPrivate'))

  const choose = (channelId: string) => {
    if (!channelId) {
      link.mutate(null)
      return
    }
    const picked = options.find((o) => o.channelId === channelId)
    if (!picked) return
    if (d.memberCount > 0) setAsking(picked)
    else link.mutate(channelId)
  }
  const added = link.data && link.data.link && link.data.link.channelId === current?.channelId ? link.data.added : null

  return (
    <section className="dept-card dept-channel" aria-labelledby="dp-channel">
      <span className="dept-channel-icon" aria-hidden="true">
        <HashIcon width={18} height={18} />
      </span>
      <span className="dept-channel-text">
        <h3 id="dp-channel">{t('admin.departments.channel')}</h3>
        <span className="dept-sub">
          {options.length === 0 && channels.data && !current ? t('admin.departments.channelNoOptions') : t('admin.departments.channelHint')}
        </span>
      </span>
      {current ? (
        <span className="dept-channel-current">
          <span className="dept-channel-name name-clip" title={`# ${current.channelName} · ${current.teamName}`}>
            # {current.channelName}
          </span>
          <span className="dept-sub name-clip">
            {added != null && added > 0 ? t('admin.departments.channelAdded', { count: added }) : current.teamName}
          </span>
        </span>
      ) : (
        channels.data && <span className="dept-channel-current is-off">{t('admin.departments.channelNone')}</span>
      )}
      {options.length > 0 && (
        <SelectMenu
          className="dept-move"
          value={current?.channelId ?? ''}
          label={t('admin.departments.channelLabel', { name })}
          options={[
            ...(current ? [{ value: '', label: t('admin.departments.channelUnlink') }] : []),
            ...options.map((o) => ({ value: o.channelId, label: `# ${o.name}`, hint: `${o.teamName} · ${kind(o)}` })),
          ]}
          onChange={choose}
          disabled={link.isPending}
          trigger={
            <>
              {current ? t('admin.departments.channelChange') : t('admin.departments.channelPick')}
              <ChevronDownIcon width={13} height={13} aria-hidden="true" className="dept-move-chevron" />
            </>
          }
        />
      )}
      {current && (
        <div className="dept-daily">
          <Switch
            icon={<ClockIcon width={16} height={16} aria-hidden="true" />}
            label={t('admin.departments.dailyReport')}
            hint={t('admin.departments.dailyReportHint', { channel: current.channelName })}
            checked={daily.isPending ? daily.variables === true : current.dailyReport}
            disabled={daily.isPending}
            onChange={(on) => daily.mutate(on)}
          />
        </div>
      )}
      <ErrorNotice error={link.error ?? daily.error ?? channels.error} />
      {asking && (
        <Dialog
          open
          title={t('admin.departments.channelConfirmTitle', { channel: asking.name })}
          onClose={() => setAsking(null)}
          actions={
            <>
              <Button variant="quiet" onClick={() => setAsking(null)}>
                {t('common.cancel')}
              </Button>
              <Button busy={link.isPending} onClick={() => link.mutate(asking.channelId, { onSuccess: () => setAsking(null) })}>
                {t('admin.departments.channelConfirm')}
              </Button>
            </>
          }
        >
          <p className="dialog-text">
            {t('admin.departments.channelConfirmText', { count: d.memberCount, team: asking.teamName })}
          </p>
          <ErrorNotice error={link.error} />
        </Dialog>
      )}
    </section>
  )
}

/** 把人加进这个部门：公司里不在这个部门的人，可以搜、可以多选；选好的人从原来的部门移过来 */
function AddPeopleDialog({
  department: d,
  departments,
  employees,
  onClose,
}: {
  department: DepartmentRow
  departments: DepartmentRow[]
  employees: Employee[]
  onClose: () => void
}) {
  const { t, i18n } = useTranslation()
  const lang = i18n.language
  const [query, setQuery] = useState('')
  const [picked, setPicked] = useState<string[]>([])
  const add = useAdminAction((ids: string[]) => moveToDepartment(d.id, ids))
  const words = query.trim().toLowerCase()
  const names = new Map(departments.map((x) => [x.id, departmentLabel(x, lang)]))
  const outside = employees
    .filter((e) => e.department?.id !== d.id)
    .sort((a, b) => a.displayName.localeCompare(b.displayName, lang))
  const shown = outside.filter((e) => !words || e.displayName.toLowerCase().includes(words) || e.email.toLowerCase().includes(words))
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))

  return (
    <Dialog
      open
      title={t('admin.departments.addTitle', { name: departmentLabel(d, lang) })}
      onClose={onClose}
      className="dept-people-dialog"
      actions={
        <>
          <Button variant="quiet" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            disabled={picked.length === 0}
            busy={add.isPending}
            onClick={() => add.mutate(picked, { onSuccess: onClose })}
          >
            {t('admin.departments.addSubmit', { count: picked.length })}
          </Button>
        </>
      }
    >
      <p className="dialog-text">{t('admin.departments.addLead')}</p>
      {outside.length === 0 ? (
        <p className="dept-hint">{t('admin.departments.addNone')}</p>
      ) : (
        <>
          <span className="employee-search-box dept-people-search">
            <SearchIcon width={16} height={16} aria-hidden="true" />
            <input
              type="search"
              className="input employee-search"
              value={query}
              autoFocus
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('admin.departments.addSearch')}
              aria-label={t('admin.departments.addSearch')}
            />
          </span>
          {shown.length === 0 && <p className="dept-hint">{t('admin.departments.addNoMatch')}</p>}
          <ul className="dept-people">
            {shown.map((e) => {
              const on = picked.includes(e.id)
              const from = e.department ? names.get(e.department.id) : null
              return (
                <li key={e.id}>
                  <label className={on ? 'dept-person is-on' : 'dept-person'}>
                    <input type="checkbox" checked={on} onChange={() => toggle(e.id)} />
                    <Avatar name={e.displayName} seed={e.id} size={32} src={e.avatarUrl} />
                    <span className="dept-member-text">
                      <span className="dept-member-name name-clip">{e.displayName}</span>
                      <span className="dept-sub name-clip">
                        {from ? t('admin.departments.nowIn', { name: from }) : t('admin.departments.noDepartment')}
                        {' · '}
                        {e.email}
                      </span>
                    </span>
                    <span className="dept-check" aria-hidden="true">
                      {on && <CheckIcon width={14} height={14} />}
                    </span>
                  </label>
                </li>
              )
            })}
          </ul>
        </>
      )}
      <ErrorNotice error={add.error} />
    </Dialog>
  )
}
