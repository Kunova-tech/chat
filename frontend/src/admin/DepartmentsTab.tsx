import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { deleteDepartment, useAdminAction, useDepartments, type DepartmentRow } from '../api/admin'
import { departmentLabel } from '../profile/details'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { SearchIcon } from '../ui/icons'
import { ErrorNotice } from '../ui/ErrorNotice'
import { DepartmentDialog } from './DepartmentDialog'

/**
 * 管理后台的「部门」页（ADR-0026）：本公司的部门，每个有中文名、英文名（至少一个）和人数。
 * 中文界面显示中文名、英文界面显示英文名，缺的那个用另一个顶上，所以两种名字都填好最好。
 * 改名马上在资料卡、员工列表里生效；还有人的部门删不了（按钮灰着，写明原因）
 */
export function DepartmentsTab({ creating, onCreating }: { creating: boolean; onCreating: (open: boolean) => void }) {
  const { t, i18n } = useTranslation()
  const departments = useDepartments()
  // 「新建部门」在页头右上角（和「添加员工」「新建团队」同一个位置），这里只管改名
  const [editing, setEditing] = useState<DepartmentRow | null>(null)
  const [query, setQuery] = useState('')
  const [deleting, setDeleting] = useState<DepartmentRow | null>(null)
  const remove = useAdminAction((id: string) => deleteDepartment(id))
  const words = query.trim().toLowerCase()
  const rows = [...(departments.data ?? [])]
    .filter((d) => !words || [d.nameZh, d.nameEn].some((n) => n?.toLowerCase().includes(words)))
    .sort((a, b) => departmentLabel(a, i18n.language).localeCompare(departmentLabel(b, i18n.language), i18n.language))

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
                      onClick={() => {
                        remove.reset()
                        setDeleting(d)
                      }}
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
    </div>
  )
}
