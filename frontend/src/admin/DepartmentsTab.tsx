import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { deleteDepartment, useAdminAction, useDepartments, useEmployees, type DepartmentRow } from '../api/admin'
import { departmentLabel } from '../profile/details'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { PlusIcon, SearchIcon, WarnIcon } from '../ui/icons'
import { ErrorNotice } from '../ui/ErrorNotice'
import { DepartmentDialog } from './DepartmentDialog'
import { AssignDialog, DepartmentDetail, DepartmentIcon } from './DepartmentParts'
import { otherName } from './departments'

/**
 * 管理后台的「部门」页（ADR-0026）：本公司的部门，每个有中文名、英文名（至少一个）和人数。
 * 中文界面显示中文名、英文界面显示英文名，缺的那个用另一个顶上，所以两种名字都填好最好。
 * 改名马上在资料卡、员工列表里生效；还有人的部门删不了（按钮灰着，写明原因）。
 * split（电脑，和员工页一样的名单加详情，照设计系统里的部门页画）：左边名单（搜索、＋新建部门、A–Z / 人数最多、
 * 有人没部门时一条提醒加「分配」），右边是选中的部门（DepartmentParts.tsx）：图标、两个名字、人数、负责人、成员（设负责人、移到别的部门、加人）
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
  const [assigning, setAssigning] = useState(false)
  // 名单排序：A–Z（按界面语言的名字）或人数多的在前
  const [sort, setSort] = useState<'az' | 'largest'>('az')
  const remove = useAdminAction((id: string) => deleteDepartment(id))
  const words = query.trim().toLowerCase()
  const rows = [...(departments.data ?? [])]
    .filter((d) => !words || [d.nameZh, d.nameEn].some((n) => n?.toLowerCase().includes(words)))
    .sort(
      (a, b) =>
        (sort === 'largest' ? b.memberCount - a.memberCount : 0) ||
        departmentLabel(a, i18n.language).localeCompare(departmentLabel(b, i18n.language), i18n.language),
    )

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

  if (split) {
    // 选的部门被搜掉了就看第一个
    const picked = rows.find((d) => d.id === pickedId) ?? rows[0] ?? null
    const staff = employees.data ?? []
    const members = picked ? staff.filter((e) => e.department?.id === picked.id) : []
    const unassigned = staff
      .filter((e) => !e.department)
      .sort((a, b) => a.displayName.localeCompare(b.displayName, i18n.language))
    // 「有 N 人没有部门」：数字单独加粗，所以按占位符切开
    const [before, after] = t('admin.departments.unassigned', { count: unassigned.length, n: '\u0001' }).split('\u0001')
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
            <Button
              className="employee-add"
              aria-label={t('admin.departments.create')}
              title={t('admin.departments.create')}
              onClick={() => onCreating(true)}
            >
              <PlusIcon width={17} height={17} />
            </Button>
          </div>
          <div className="employee-chips" role="group" aria-label={t('admin.departments.sortLabel')}>
            {(['az', 'largest'] as const).map((key) => (
              <button
                key={key}
                type="button"
                className="employee-chip"
                aria-pressed={sort === key}
                onClick={() => setSort(key)}
              >
                {key === 'az' ? t('admin.departments.sortAz') : t('admin.departments.sortLargest')}
              </button>
            ))}
          </div>
          {unassigned.length > 0 && departments.data && departments.data.length > 0 && (
            <div className="dept-notice" role="status">
              <WarnIcon width={16} height={16} aria-hidden="true" />
              <span>
                {before}
                <b>{unassigned.length}</b>
                {after}
              </span>
              <button type="button" className="dept-notice-link" onClick={() => setAssigning(true)}>
                {t('admin.departments.assign')}
              </button>
            </div>
          )}
          <ErrorNotice error={departments.error} />
          {departments.isPending && <p className="empty">{t('common.loading')}</p>}
          {departments.data?.length === 0 && <p className="empty">{t('admin.departments.empty')}</p>}
          {words && departments.data && departments.data.length > 0 && rows.length === 0 && (
            <p className="empty">{t('admin.departments.noMatch')}</p>
          )}
          <ul className="employee-list">
            {rows.map((d) => (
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
                      <span className="admin-name-text name-clip">{departmentLabel(d, i18n.language)}</span>
                    </span>
                    <span className="employee-item-sub name-clip">
                      {[otherName(d, i18n.language), d.headName && t('admin.departments.headOf', { name: d.headName })]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </span>
                  <span className="dept-count" aria-label={t('admin.departments.people', { count: d.memberCount })}>
                    {d.memberCount}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
        <div className="employee-detail-pane">
          {picked && (
            <DepartmentDetail
              key={picked.id}
              department={picked}
              departments={departments.data ?? []}
              members={members}
              employees={staff}
              onEdit={() => setEditing(picked)}
              onDelete={() => askDelete(picked)}
            />
          )}
        </div>
        {assigning && (
          <AssignDialog people={unassigned} departments={departments.data ?? []} onClose={() => setAssigning(false)} />
        )}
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
                  </td>
                  <td data-label={t('admin.departments.nameEn')} className={d.nameEn ? undefined : 'muted'}>
                    {d.nameEn || t('admin.departments.missing')}
                  </td>
                  <td data-label={t('admin.departments.members')}>{d.memberCount}</td>
                  <td className="admin-actions">
                    <Button variant="quiet" size="small" aria-describedby={nameId} onClick={() => setEditing(d)}>
                      {t('admin.departments.edit')}
                    </Button>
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
