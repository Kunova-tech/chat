import { useState, type CSSProperties } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import {
  addToDepartment,
  linkDepartmentChannel,
  setDailyReport,
  moveToDepartment,
  removeFromDepartment,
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
import { allDepartments, departmentLabel, departmentLabels } from '../profile/details'
import type { AiosState } from '../api/aios'
import { AiosPageLink, GoneDepartment } from './AiosParts'
import { otherName } from './departments'
import { PersonAvatar } from '../chat/PersonAvatar'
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
  LinkIcon,
  LockIcon,
  PencilIcon,
  PlusIcon,
  SearchIcon,
  SmileIcon,
} from '../ui/icons'
import { SelectMenu } from '../ui/SelectMenu'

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
 * 「名称」卡片（两种界面各显示什么）；「成员」卡片（移到别的部门、移出、加人）。一个人可以在几个部门：
 * 加人不离开原来的部门，这里不是他的主部门时写明主部门是哪个。
 * 跟着 AIOS 的部门：名字去 AIOS 改，这里只改中文名和图标，不能删；AIOS 已经删了的多一张卡片，把人都移走
 */
export function DepartmentDetail({
  department: d,
  departments,
  members,
  employees,
  aios,
  onEdit,
  onDelete,
  onPair,
}: {
  department: DepartmentRow
  departments: DepartmentRow[]
  members: Employee[]
  employees: Employee[]
  /** 部门跟不跟着 AIOS（ADR-0042） */
  aios: AiosState | undefined
  onEdit: () => void
  onDelete: () => void
  onPair: () => void
}) {
  const { t, i18n } = useTranslation()
  const lang = i18n.language
  const [picking, setPicking] = useState(false)
  const [adding, setAdding] = useState(false)
  // to 是空的就是只移出
  const move = useAdminAction(async ({ to, userId }: { to: string; userId: string }) => {
    if (to) await moveToDepartment(to, [userId], d.id)
    else await removeFromDepartment(d.id, userId)
  })
  const name = departmentLabel(d, lang)
  const other = otherName(d, lang)
  const linked = !!aios?.link
  const fromAios = !!d.aiosId && !d.aiosGone
  const elsewhere = departments
    .filter((x) => x.id !== d.id && !x.aiosGone)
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
          {fromAios ? (
            <p className="aios-from">
              <span role="img" aria-label={t('admin.aios.from')} title={t('admin.aios.from')}>
                <LockIcon width={13} height={13} aria-hidden="true" />
              </span>
              {[other, t('admin.departments.people', { count: d.memberCount })].filter(Boolean).join(' · ')}
            </p>
          ) : (
            <p>{[other, t('admin.departments.people', { count: d.memberCount })].filter(Boolean).join(' · ')}</p>
          )}
        </div>
        <div className="department-actions">
          {linked && !d.aiosId && (
            <Button variant="quiet" onClick={onPair}>
              <LinkIcon width={16} height={16} aria-hidden="true" />
              {t('admin.aios.pair')}
            </Button>
          )}
          {!d.aiosGone && (
            <Button variant="quiet" onClick={onEdit}>
              <PencilIcon width={16} height={16} aria-hidden="true" />
              {t(!fromAios ? 'admin.departments.edit' : d.nameZh ? 'admin.aios.editZh' : 'admin.aios.addZh')}
            </Button>
          )}
          {fromAios ? (
            <AiosPageLink page={aios?.page}>{t('admin.aios.editThere')}</AiosPageLink>
          ) : (
            <Button
              variant="quiet"
              className="dept-delete"
              disabled={d.memberCount > 0}
              title={d.memberCount > 0 ? t('admin.departments.inUse') : undefined}
              onClick={onDelete}
            >
              {t('admin.departments.delete')}
            </Button>
          )}
        </div>
      </header>

      {d.aiosGone && <GoneDepartment department={d} departments={departments} members={members} />}

      <DepartmentChannel department={d} />

      <section className="dept-card" aria-labelledby="dp-members">
        <div className="dept-card-head">
          <h3 id="dp-members">{t('admin.departments.people')}</h3>
          {!d.aiosGone && (
            <Button variant="quiet" size="small" onClick={() => setAdding(true)}>
              <PlusIcon width={15} height={15} aria-hidden="true" />
              {t('admin.departments.addPeople')}
            </Button>
          )}
        </div>
        <ErrorNotice error={move.error} />
        {sorted.length === 0 ? (
          <p className="dept-hint">{t('admin.departments.noMembers')}</p>
        ) : (
          <ul className="dept-members">
            {sorted.map((e) => {
              const main = allDepartments(e)[0]
              const inThese = new Set(allDepartments(e).map((x) => x.id))
              const targets = elsewhere.filter((x) => !inThese.has(x.value))
              const busy = move.isPending && move.variables?.userId === e.id
              return (
                <li key={e.id} className="dept-member">
                  <PersonAvatar name={e.displayName} userId={e.id} size={40} src={e.avatarUrl} active={e.status === 'active'} />
                  <span className="dept-member-text">
                    <span className="dept-member-name">
                      <Link to={`/admin?person=${e.id}`} replace className="name-clip">
                        {e.displayName}
                      </Link>
                    </span>
                    <span className="dept-sub name-clip">
                      {main && main.id !== d.id && `${t('admin.departments.mainIs', { name: departmentLabel(main, lang) })} · `}
                      {e.email}
                    </span>
                  </span>
                  {targets.length > 0 && (
                    // 一个小按钮「移到 ›」，点开是别的部门；移的时候按钮转圈
                    <SelectMenu
                      className="dept-move"
                      value=""
                      label={t('admin.departments.moveToLabel', { name: e.displayName })}
                      options={targets}
                      onChange={(to) => to && move.mutate({ to, userId: e.id })}
                      disabled={busy}
                      trigger={
                        <>
                          <ArrowRightIcon width={14} height={14} aria-hidden="true" />
                          {t('admin.departments.moveTo')}
                          <ChevronDownIcon width={13} height={13} aria-hidden="true" className="dept-move-chevron" />
                        </>
                      }
                    />
                  )}
                  <button
                    type="button"
                    className="dept-move dept-remove"
                    aria-label={t('admin.departments.removeLabel', { name: e.displayName })}
                    title={t('admin.departments.removeLabel', { name: e.displayName })}
                    disabled={busy}
                    onClick={() => move.mutate({ to: '', userId: e.id })}
                  >
                    {t('admin.departments.remove')}
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </section>

      {picking && <DepartmentIconDialog department={d} onClose={() => setPicking(false)} />}
      {adding && (
        <AddPeopleDialog department={d} employees={employees} onClose={() => setAdding(false)} />
      )}
    </section>
  )
}

/**
 * 部门频道：一行，左边说明，右边是连着的频道和「换频道」菜单（没连是「选频道」）。
 * 只是定下部门的日报写在哪个频道：不会把任何人加进频道或团队（谁在频道里由频道自己管）
 */
function DepartmentChannel({ department: d }: { department: DepartmentRow }) {
  const { t, i18n } = useTranslation()
  const lang = i18n.language
  const channels = useDepartmentChannels()
  const link = useAdminAction((channelId: string | null) => linkDepartmentChannel(d.id, channelId))
  const current: DepartmentChannelLink | undefined = channels.data?.links.find((l) => l.departmentId === d.id)
  const options = channels.data?.options ?? []
  const name = departmentLabel(d, lang)
  const kind = (o: DepartmentChannelOption) =>
    t(o.isDefault ? 'admin.departments.channelDefault' : o.isPrivate ? 'admin.departments.channelPrivate' : 'admin.departments.channelEveryone')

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
          <span className="dept-sub name-clip">{current.teamName}</span>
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
          onChange={(channelId) => link.mutate(channelId || null)}
          disabled={link.isPending}
          trigger={
            <>
              {current ? t('admin.departments.channelChange') : t('admin.departments.channelPick')}
              <ChevronDownIcon width={13} height={13} aria-hidden="true" className="dept-move-chevron" />
            </>
          }
        />
      )}
      {current && <DailyReportRow key={current.channelId} department={d} link={current} />}
      <ErrorNotice error={link.error ?? channels.error} />
    </section>
  )
}

/**
 * 日报提醒：部门频道卡片的最后一行。左边时钟图标和说明（和上面「部门频道」对齐），右边是几点（部门自己定）和开关。
 * 时间改完离开输入框或按回车才保存，改到一半不发请求
 */
function DailyReportRow({ department: d, link }: { department: DepartmentRow; link: DepartmentChannelLink }) {
  const { t } = useTranslation()
  const save = useAdminAction((v: { on: boolean; at?: string }) => setDailyReport(d.id, v.on, v.at))
  const [at, setAt] = useState(link.dailyReportAt)
  const on = save.isPending && save.variables ? save.variables.on : link.dailyReport
  const commitTime = () => {
    if (/^\d{2}:\d{2}$/.test(at) && at !== link.dailyReportAt) save.mutate({ on, at })
    else if (!at) setAt(link.dailyReportAt)
  }
  const labelId = `dp-daily-${d.id}`
  const hintId = `dp-daily-hint-${d.id}`
  return (
    <div className="dept-daily">
      <span className="dept-channel-icon is-quiet" aria-hidden="true">
        <ClockIcon width={17} height={17} />
      </span>
      <span className="dept-channel-text">
        <span className="dept-daily-label" id={labelId}>
          {t('admin.departments.dailyReport')}
        </span>
        <span className="dept-sub" id={hintId}>
          {t('admin.departments.dailyReportHint', { channel: link.channelName })}
          {link.notInChannel > 0 && (
            <span className="dept-daily-missing">
              {t('admin.departments.dailyReportMissing', { count: link.notInChannel, channel: link.channelName })}
            </span>
          )}
        </span>
      </span>
      <input
        type="time"
        className="dept-daily-time"
        value={at}
        aria-label={t('admin.departments.dailyReportTime')}
        disabled={save.isPending}
        onChange={(e) => setAt(e.target.value)}
        onBlur={commitTime}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commitTime()
        }}
      />
      <input
        type="checkbox"
        role="switch"
        className="switch"
        checked={on}
        disabled={save.isPending}
        aria-labelledby={labelId}
        aria-describedby={hintId}
        onChange={(e) => save.mutate({ on: e.target.checked })}
      />
      <ErrorNotice error={save.error} />
    </div>
  )
}

/** 把人加进这个部门：公司里不在这个部门的人，可以搜、可以多选；选好的人从原来的部门移过来 */
function AddPeopleDialog({
  department: d,
  employees,
  onClose,
}: {
  department: DepartmentRow
  employees: Employee[]
  onClose: () => void
}) {
  const { t, i18n } = useTranslation()
  const lang = i18n.language
  const [query, setQuery] = useState('')
  const [picked, setPicked] = useState<string[]>([])
  const add = useAdminAction((ids: string[]) => addToDepartment(d.id, ids))
  const words = query.trim().toLowerCase()
  const outside = employees
    .filter((e) => !allDepartments(e).some((x) => x.id === d.id))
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
              const now = departmentLabels(e, lang).join(t('chat.nameSeparator'))
              return (
                <li key={e.id}>
                  <label className={on ? 'dept-person is-on' : 'dept-person'}>
                    <input type="checkbox" checked={on} onChange={() => toggle(e.id)} />
                    <PersonAvatar name={e.displayName} userId={e.id} size={32} src={e.avatarUrl} active={e.status === 'active'} />
                    <span className="dept-member-text">
                      <span className="dept-member-name name-clip">{e.displayName}</span>
                      <span className="dept-sub name-clip">
                        {now ? t('admin.departments.nowIn', { name: now }) : t('admin.departments.noDepartment')}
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
