import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { deleteDepartment, useAdminAction, useDepartments, useEmployees, type DepartmentRow } from '../api/admin'
import { departmentLabel } from '../profile/details'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { Avatar } from '../ui/Avatar'
import { BuildingIcon, PlusIcon, SearchIcon } from '../ui/icons'
import { ErrorNotice } from '../ui/ErrorNotice'
import { DepartmentDialog } from './DepartmentDialog'

/**
 * 管理后台的「部门」页（ADR-0026）：本公司的部门，每个有中文名、英文名（至少一个）和人数。
 * 中文界面显示中文名、英文界面显示英文名，缺的那个用另一个顶上，所以两种名字都填好最好。
 * 改名马上在资料卡、员工列表里生效；还有人的部门删不了（按钮灰着，写明原因）。
 * split（电脑，和员工页一样的名单加详情）：左边名单（搜索、＋新建部门），右边是选中的部门：两个名字、人数、修改、删除，
 * 下面是部门里的人（点了去员工页看他）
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
  const remove = useAdminAction((id: string) => deleteDepartment(id))
  const words = query.trim().toLowerCase()
  const rows = [...(departments.data ?? [])]
    .filter((d) => !words || [d.nameZh, d.nameEn].some((n) => n?.toLowerCase().includes(words)))
    .sort((a, b) => departmentLabel(a, i18n.language).localeCompare(departmentLabel(b, i18n.language), i18n.language))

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
    const members = picked
      ? (employees.data ?? [])
          .filter((e) => e.department?.id === picked.id)
          .sort((a, b) => a.displayName.localeCompare(b.displayName, i18n.language))
      : []
    // 名单第二行写另一种语言的名字；只填了一个的，上面已经显示它了，不重复
    const otherName = (d: DepartmentRow) => (d.nameZh && d.nameEn ? (i18n.language.startsWith('zh') ? d.nameEn : d.nameZh) : '')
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
                  className="employee-item"
                  aria-current={picked?.id === d.id ? 'true' : undefined}
                  onClick={() => setPickedId(d.id)}
                >
                  <span className="department-icon" aria-hidden="true">
                    <BuildingIcon width={18} height={18} />
                  </span>
                  <span className="employee-item-text">
                    <span className="employee-item-name">
                      <span className="admin-name-text name-clip">{departmentLabel(d, i18n.language)}</span>
                    </span>
                    <span className="employee-item-sub name-clip">
                      {[t('admin.departments.people', { count: d.memberCount }), otherName(d)].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
        <div className="employee-detail-pane">
          {picked ? (
            <section className="employee-panel is-inline" aria-labelledby="dp-name">
              <header className="employee-panel-head">
                <span className="department-icon is-big" aria-hidden="true">
                  <BuildingIcon width={30} height={30} />
                </span>
                <div className="employee-panel-who">
                  <h2 id="dp-name" className="name-wrap">
                    {departmentLabel(picked, i18n.language)}
                  </h2>
                  <p className="employee-panel-sub">{t('admin.departments.lead')}</p>
                </div>
                <div className="department-actions">
                  <Button variant="quiet" size="small" onClick={() => setEditing(picked)}>
                    {t('admin.departments.edit')}
                  </Button>
                  <Button
                    variant="quiet"
                    size="small"
                    disabled={picked.memberCount > 0}
                    title={picked.memberCount > 0 ? t('admin.departments.inUse') : undefined}
                    onClick={() => askDelete(picked)}
                  >
                    {t('admin.departments.delete')}
                  </Button>
                </div>
              </header>
              <dl className="employee-facts">
                <div className="employee-fact">
                  <dt>{t('admin.departments.nameZh')}</dt>
                  <dd className={picked.nameZh ? undefined : 'muted'}>{picked.nameZh || t('admin.departments.missing')}</dd>
                </div>
                <div className="employee-fact">
                  <dt>{t('admin.departments.nameEn')}</dt>
                  <dd className={picked.nameEn ? undefined : 'muted'}>{picked.nameEn || t('admin.departments.missing')}</dd>
                </div>
                <div className="employee-fact">
                  <dt>{t('admin.departments.members')}</dt>
                  <dd>{picked.memberCount}</dd>
                </div>
              </dl>
              <section className="employee-section" aria-labelledby="dp-members">
                <h3 id="dp-members">{t('admin.departments.membersSection')}</h3>
                {members.length === 0 ? (
                  <p className="field-hint">{t('admin.departments.noMembers')}</p>
                ) : (
                  <ul className="department-members">
                    {members.map((e) => (
                      <li key={e.id}>
                        <Link to={`/admin?person=${e.id}`} className="employee-item" replace>
                          <Avatar name={e.displayName} seed={e.id} size={32} src={e.avatarUrl} />
                          <span className="employee-item-text">
                            <span className="employee-item-name">
                              <span className="name-clip">{e.displayName}</span>
                            </span>
                            <span className="employee-item-sub name-clip">{e.email}</span>
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </section>
          ) : null}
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
