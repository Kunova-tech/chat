import { useState, type CSSProperties } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import {
  moveToDepartment,
  setDepartmentHead,
  updateDepartment,
  useAdminAction,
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
import { BuildingIcon, CheckIcon, PencilIcon, PlusIcon, SearchIcon, SmileIcon } from '../ui/icons'
import { SelectMenu } from '../ui/SelectMenu'

/*
 * 「部门」页（电脑上名单加详情）的小零件，照设计系统里的部门页画（2026-12）：
 * 部门图标、右边的详情（大图标、两张数字卡、名称、成员）、选图标、加人、给没有部门的人分配部门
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
  const head = useAdminAction((userId: string | null) => setDepartmentHead(d.id, userId))
  const move = useAdminAction(({ to, userId }: { to: string; userId: string }) => moveToDepartment(to, [userId]))
  const name = departmentLabel(d, lang)
  const other = otherName(d, lang)
  const elsewhere = departments
    .filter((x) => x.id !== d.id)
    .map((x) => ({ value: x.id, label: departmentLabel(x, lang) }))
    .sort((a, b) => a.label.localeCompare(b.label, lang))
  // 负责人排最前，其余按名字
  const sorted = [...members].sort(
    (a, b) => Number(b.id === d.headId) - Number(a.id === d.headId) || a.displayName.localeCompare(b.displayName, lang),
  )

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

      <dl className="dept-stats">
        <div className="dept-stat">
          <dt>{t('admin.departments.statPeople')}</dt>
          <dd>{d.memberCount}</dd>
        </div>
        <div className="dept-stat">
          <dt>{t('admin.departments.statHead')}</dt>
          <dd className={d.headName ? undefined : 'is-off'}>{d.headName ?? '—'}</dd>
        </div>
      </dl>

      <section className="dept-card" aria-labelledby="dp-names">
        <div className="dept-card-head">
          <h3 id="dp-names">{t('admin.departments.names')}</h3>
          <span className="dept-hint">{t('admin.departments.namesHint')}</span>
        </div>
        <div className="dept-names">
          <span className={d.nameZh ? 'dept-name' : 'dept-name is-missing'}>
            <span className="dept-lang" aria-hidden="true">
              中
            </span>
            {t('admin.departments.zhUi')}
            <b>{d.nameZh || t('admin.departments.missing')}</b>
          </span>
          <span className={d.nameEn ? 'dept-name' : 'dept-name is-missing'}>
            <span className="dept-lang" aria-hidden="true">
              EN
            </span>
            {t('admin.departments.enUi')}
            <b>{d.nameEn || t('admin.departments.missing')}</b>
          </span>
        </div>
      </section>

      <section className="dept-card" aria-labelledby="dp-members">
        <div className="dept-card-head">
          <h3 id="dp-members">{t('admin.departments.people')}</h3>
          <Button variant="quiet" size="small" onClick={() => setAdding(true)}>
            <PlusIcon width={15} height={15} aria-hidden="true" />
            {t('admin.departments.addPeople')}
          </Button>
        </div>
        <ErrorNotice error={head.error ?? move.error} />
        {sorted.length === 0 ? (
          <p className="dept-hint">{t('admin.departments.noMembers')}</p>
        ) : (
          <ul className="dept-members">
            {sorted.map((e) => {
              const isHead = e.id === d.headId
              return (
                <li key={e.id} className="dept-member">
                  <Avatar name={e.displayName} seed={e.id} size={40} src={e.avatarUrl} />
                  <span className="dept-member-text">
                    <span className="dept-member-name">
                      <Link to={`/admin?person=${e.id}`} replace className="name-clip">
                        {e.displayName}
                      </Link>
                      {isHead && <span className="dept-badge">{t('admin.departments.head')}</span>}
                    </span>
                    <span className="dept-sub name-clip">{e.email}</span>
                  </span>
                  <Button
                    variant="text"
                    size="small"
                    className="dept-head-toggle"
                    busy={head.isPending && head.variables === (isHead ? null : e.id)}
                    onClick={() => head.mutate(isHead ? null : e.id)}
                  >
                    {isHead ? t('admin.departments.unsetHead') : t('admin.departments.makeHead')}
                  </Button>
                  {elsewhere.length > 0 && (
                    <SelectMenu
                      className="dept-move"
                      value=""
                      label={t('admin.departments.moveToLabel', { name: e.displayName })}
                      options={[{ value: '', label: t('admin.departments.moveTo') }, ...elsewhere]}
                      onChange={(to) => to && move.mutate({ to, userId: e.id })}
                    />
                  )}
                </li>
              )
            })}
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

/** 给没有部门的人选部门：一人一行，选了马上放进去，那一行就走了 */
export function AssignDialog({
  people,
  departments,
  onClose,
}: {
  people: Employee[]
  departments: DepartmentRow[]
  onClose: () => void
}) {
  const { t, i18n } = useTranslation()
  const lang = i18n.language
  const move = useAdminAction(({ to, userId }: { to: string; userId: string }) => moveToDepartment(to, [userId]))
  const options = departments
    .map((x) => ({ value: x.id, label: departmentLabel(x, lang) }))
    .sort((a, b) => a.label.localeCompare(b.label, lang))
  return (
    <Dialog
      open
      title={t('admin.departments.assignTitle')}
      onClose={onClose}
      className="dept-people-dialog"
      actions={<Button onClick={onClose}>{t('admin.departments.assignClose')}</Button>}
    >
      <p className="dialog-text">{t('admin.departments.assignLead')}</p>
      {people.length === 0 ? (
        <p className="dept-hint">{t('admin.departments.assignDone')}</p>
      ) : (
        <ul className="dept-people">
          {people.map((e) => (
            <li key={e.id} className="dept-person">
              <Avatar name={e.displayName} seed={e.id} size={32} src={e.avatarUrl} />
              <span className="dept-member-text">
                <span className="dept-member-name name-clip">{e.displayName}</span>
                <span className="dept-sub name-clip">{e.email}</span>
              </span>
              <SelectMenu
                className="dept-move"
                value=""
                label={t('admin.departments.pickDepartmentFor', { name: e.displayName })}
                options={[{ value: '', label: t('admin.departments.pickDepartment') }, ...options]}
                onChange={(to) => to && move.mutate({ to, userId: e.id })}
              />
            </li>
          ))}
        </ul>
      )}
      <ErrorNotice error={move.error} />
    </Dialog>
  )
}
