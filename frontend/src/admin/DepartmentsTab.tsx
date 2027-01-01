import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import { deleteDepartment, departmentsKey, employeesKey, useAdminAction, useDepartments, useEmployees, type DepartmentRow } from '../api/admin'
import { useAios } from '../api/aios'
import { allDepartments, departmentLabel } from '../profile/details'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { PlusIcon, SearchIcon, SortIcon } from '../ui/icons'
import { ErrorNotice } from '../ui/ErrorNotice'
import { AiosPairing } from './AiosPairing'
import { AiosPageLink, AiosStrip } from './AiosParts'
import { DepartmentDialog } from './DepartmentDialog'
import { DepartmentDetail, DepartmentIcon } from './DepartmentParts'
import { otherName } from './departments'

/** 集团下面几家公司的部门分开列：总部（和只在 chat 的）在前，再一家一段 */
function outlets(rows: DepartmentRow[], headOffice: string) {
  const own = rows.filter((d) => !d.aiosCompany)
  const names = [...new Set(rows.flatMap((d) => d.aiosCompany ?? []))].sort((a, b) => a.localeCompare(b))
  const groups = names.map((name): [string, DepartmentRow[]] => [name, rows.filter((d) => d.aiosCompany === name)])
  return own.length > 0 ? [[headOffice, own] as [string, DepartmentRow[]], ...groups] : groups
}

/** 段名已经写着是哪一家，这里的名字不用再带一遍 */
const withoutOutlet = (name: string, d: DepartmentRow) =>
  d.aiosCompany && name.startsWith(`${d.aiosCompany} · `) ? name.slice(d.aiosCompany.length + 3) : name

/**
 * 管理后台的「部门」页（ADR-0026）：本公司的部门，每个有中文名、英文名（至少一个）和人数。
 * 中文界面显示中文名、英文界面显示英文名，缺的那个用另一个顶上，所以两种名字都填好最好。
 * 改名马上在资料卡、员工列表里生效；还有人的部门删不了（按钮灰着，写明原因）。
 * split（电脑，和员工页一样的名单加详情，照设计系统里的部门页画）：左边名单（搜索、＋新建部门、A–Z / 人数最多、
 * 有人没部门时一条提醒加「分配」），右边是选中的部门（DepartmentParts.tsx）：图标、两个名字、人数、负责人、成员（设负责人、移到别的部门、加人）
 *
 * 部门可以跟着 AIOS（ADR-0042，连谁由超级管理员在「所有公司」定）：名单上面一条写几点更新的，从那里打开对照表（AiosPairing.tsx）；
 * 连着时新部门去 AIOS 建，AIOS 来的部门只改中文名和图标。集团下面有几家公司时名单按公司分段
 */
export function DepartmentsTab({
  creating,
  onCreating,
  split = false,
}: {
  creating: boolean
  onCreating: (open: boolean) => void
  split?: boolean
}) {
  const { t, i18n } = useTranslation()
  const departments = useDepartments()
  const employees = useEmployees()
  const [pickedId, setPickedId] = useState<string | null>(null)
  // 「新建部门」在页头右上角（和「添加员工」「新建团队」同一个位置），这里只管改名
  const [editing, setEditing] = useState<DepartmentRow | null>(null)
  const [query, setQuery] = useState('')
  const [deleting, setDeleting] = useState<DepartmentRow | null>(null)
  // 名单排序：A–Z（按界面语言的名字）或人数多的在前
  const [sort, setSort] = useState<'az' | 'largest'>('az')
  const sortName = sort === 'az' ? t('admin.departments.sortAz') : t('admin.departments.sortLargest')
  const remove = useAdminAction((id: string) => deleteDepartment(id))
  const aios = useAios().data
  const link = aios?.link ?? null
  const [pairing, setPairing] = useState(false)
  // 服务器刚从 AIOS 更新过：部门名单（和员工身上的部门名）也重新拉
  const client = useQueryClient()
  const updatedAt = link?.lastOkAt
  const seen = useRef(updatedAt)
  useEffect(() => {
    if (seen.current && updatedAt && seen.current !== updatedAt) {
      void client.invalidateQueries({ queryKey: departmentsKey })
      void client.invalidateQueries({ queryKey: employeesKey })
    }
    seen.current = updatedAt
  }, [client, updatedAt])
  const words = query.trim().toLowerCase()
  const rows = [...(departments.data ?? [])]
    .filter((d) => !words || [d.nameZh, d.nameEn].some((n) => n?.toLowerCase().includes(words)))
    .sort(
      (a, b) =>
        (sort === 'largest' ? b.memberCount - a.memberCount : 0) ||
        departmentLabel(a, i18n.language).localeCompare(departmentLabel(b, i18n.language), i18n.language),
    )

  const mark = (d: DepartmentRow) =>
    d.aiosGone ? (
      <span className="employee-tag is-waiting">{t('admin.aios.goneTag')}</span>
    ) : link && !d.aiosId ? (
      <span className="aios-only">{t('admin.aios.onlyTag')}</span>
    ) : null

  const askDelete = (d: DepartmentRow) => {
    remove.reset()
    setDeleting(d)
  }
  const dialogs = (
    <>
      {creating && <DepartmentDialog department={null} onClose={() => onCreating(false)} />}
      {editing && <DepartmentDialog department={editing} onClose={() => setEditing(null)} />}
      {deleting && (
        <Dialog
          open
          title={t('admin.departments.deleteTitle', { name: departmentLabel(deleting, i18n.language) })}
          onClose={() => setDeleting(null)}
          actions={
            <>
              <Button variant="quiet" onClick={() => setDeleting(null)}>
                {t('common.cancel')}
              </Button>
              <Button
                variant="danger"
                busy={remove.isPending}
                onClick={() => remove.mutate(deleting.id, { onSuccess: () => setDeleting(null) })}
              >
                {t('admin.departments.delete')}
              </Button>
            </>
          }
        >
          <p className="dialog-text">{t('admin.departments.deleteText')}</p>
          <ErrorNotice error={remove.error} />
        </Dialog>
      )}
    </>
  )

  if (pairing && aios?.link && departments.data) {
    return <AiosPairing departments={departments.data} state={aios} onClose={() => setPairing(false)} />
  }

  if (split) {
    // 选的部门被搜掉了就看第一个
    // 没点过时选中显示出来的第一个：分段时总部在最前面，不是按字母的第一个
    const first = rows.some((d) => d.aiosCompany) ? outlets(rows, '')[0][1][0] : rows[0]
    const picked = rows.find((d) => d.id === pickedId) ?? first ?? null
    const staff = employees.data ?? []
    const members = picked ? staff.filter((e) => allDepartments(e).some((x) => x.id === picked.id)) : []
    const departmentList = (list: DepartmentRow[]) => (
      <ul className="employee-list">
        {list.map((d) => (
          <li key={d.id}>
            <button
              type="button"
              className="employee-item dept-item"
              aria-current={picked?.id === d.id ? 'true' : undefined}
              onClick={() => setPickedId(d.id)}
            >
              <DepartmentIcon department={d} />
              <span className="employee-item-text">
                <span className="employee-item-name">
                  <span className="admin-name-text name-clip">{withoutOutlet(departmentLabel(d, i18n.language), d)}</span>
                </span>
                <span className="employee-item-sub name-clip">
                  {d.aiosId && !d.nameZh && i18n.language.startsWith('zh') ? t('admin.aios.noZh') : otherName(d, i18n.language)}
                </span>
              </span>
              {mark(d)}
              <span className="dept-count" aria-label={t('admin.departments.people', { count: d.memberCount })}>
                {d.memberCount}
              </span>
            </button>
          </li>
        ))}
      </ul>
    )
    return (
      <div className="employee-split">
        <section className="employee-list-pane" aria-label={t('admin.departments.listLabel')}>
          <div className="employee-list-tools">
            <span className="employee-search-box">
              <SearchIcon width={16} height={16} aria-hidden="true" />
              <input
                type="search"
                className="input employee-search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t('admin.departments.search')}
                aria-label={t('admin.departments.search')}
              />
            </span>
            <button
              type="button"
              className="dept-sort"
              title={t('admin.departments.sortSwitch')}
              aria-label={`${t('admin.departments.sortLabel')}: ${sortName}`}
              onClick={() => setSort(sort === 'az' ? 'largest' : 'az')}
            >
              <SortIcon width={15} height={15} aria-hidden="true" />
              {sortName}
            </button>
            {!link && (
              <Button
                className="employee-add"
                aria-label={t('admin.departments.create')}
                title={t('admin.departments.create')}
                onClick={() => onCreating(true)}
              >
                <PlusIcon width={17} height={17} />
              </Button>
            )}
          </div>
          <AiosStrip state={aios} onPair={() => setPairing(true)} />
          <ErrorNotice error={departments.error} />
          {departments.isPending && <p className="empty">{t('common.loading')}</p>}
          {departments.data?.length === 0 && <p className="empty">{t('admin.departments.empty')}</p>}
          {words && departments.data && departments.data.length > 0 && rows.length === 0 && (
            <p className="empty">{t('admin.departments.noMatch')}</p>
          )}
          {rows.some((d) => d.aiosCompany) ? (
            <div className="dept-outlets">
              {outlets(rows, t('admin.aios.headOffice')).map(([name, list]) => (
                <section key={name} aria-label={name}>
                  <h3 className="platform-merchant name-clip">{name}</h3>
                  {departmentList(list)}
                </section>
              ))}
            </div>
          ) : (
            departmentList(rows)
          )}
          {link && (
            <AiosPageLink page={aios?.page} small>
              {t('admin.aios.create')}
            </AiosPageLink>
          )}
        </section>
        <div className="employee-detail-pane">
          {picked && (
            <DepartmentDetail
              key={picked.id}
              department={picked}
              departments={departments.data ?? []}
              members={members}
              employees={staff}
              aios={aios}
              onPair={() => setPairing(true)}
              onEdit={() => setEditing(picked)}
              onDelete={() => askDelete(picked)}
            />
          )}
        </div>
        {dialogs}
      </div>
    )
  }

  return (
    <div>
      {/* 和员工、团队分页一样的一行搜索框，切换分页时下面的表格不跳 */}
      <div className="employee-toolbar">
        <span className="employee-search-box">
          <SearchIcon width={16} height={16} aria-hidden="true" />
          <input
            type="search"
            className="input employee-search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('admin.departments.search')}
            aria-label={t('admin.departments.search')}
          />
        </span>
        <p className="field-hint departments-lead">{t('admin.departments.lead')}</p>
      </div>
      <AiosStrip state={aios} onPair={() => setPairing(true)} />
      <ErrorNotice error={departments.error} />
      {departments.isPending && <p className="empty">{t('common.loading')}</p>}
      {departments.data?.length === 0 && <p className="empty">{t('admin.departments.empty')}</p>}

      {words && departments.data && departments.data.length > 0 && rows.length === 0 && (
        <p className="empty">{t('admin.departments.noMatch')}</p>
      )}

      {rows.length > 0 && (
        <div className="admin-table-scroll">
        <table className="rows admin-table employees-table departments-table">
          <thead>
            <tr>
              <th scope="col">{t('admin.departments.nameZh')}</th>
              <th scope="col">{t('admin.departments.nameEn')}</th>
              <th scope="col">{t('admin.departments.members')}</th>
              <th scope="col">
                <span className="visually-hidden">{t('common.actions')}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((d) => {
              const nameId = `department-${d.id}`
              return (
                <tr key={d.id}>
                  <td data-label={t('admin.departments.nameZh')} className={d.nameZh ? undefined : 'muted'}>
                    <span className="admin-name name-wrap" id={nameId}>
                      {d.nameZh || t('admin.departments.missing')}
                    </span>
                    {mark(d)}
                  </td>
                  <td data-label={t('admin.departments.nameEn')} className={d.nameEn ? undefined : 'muted'}>
                    {d.nameEn || t('admin.departments.missing')}
                  </td>
                  <td data-label={t('admin.departments.members')}>{d.memberCount}</td>
                  <td className="admin-actions">
                    {!d.aiosGone && (
                      <Button variant="quiet" size="small" aria-describedby={nameId} onClick={() => setEditing(d)}>
                        {t(!d.aiosId ? 'admin.departments.edit' : d.nameZh ? 'admin.aios.editZh' : 'admin.aios.addZh')}
                      </Button>
                    )}
                    {(!d.aiosId || d.aiosGone) && (
                      <Button
                        variant="quiet"
                        size="small"
                        aria-describedby={nameId}
                        disabled={d.memberCount > 0}
                        title={d.memberCount > 0 ? t('admin.departments.inUse') : undefined}
                        onClick={() => askDelete(d)}
                      >
                        {t('admin.departments.delete')}
                      </Button>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
        </div>
      )}

      {dialogs}
    </div>
  )
}
