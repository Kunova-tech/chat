import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useSearchParams } from 'react-router'
import { useMe } from '../api/account'
import { useDepartments, useEmployees } from '../api/admin'
import { useAdminTeams } from '../api/teams'
import { Button } from '../ui/Button'
import { PlusIcon } from '../ui/icons'
import { AdminStats } from './AdminStats'
import { DepartmentsTab } from './DepartmentsTab'
import { EmployeesTab } from './EmployeesTab'
import { StickersTab } from './StickersTab'
import { StorageTab } from './StorageTab'
import { TeamsTab } from './TeamsTab'
import '../styles/admin.css'

const TABS = ['employees', 'departments', 'teams', 'storage', 'stickers'] as const
type Tab = (typeof TABS)[number]

/**
 * 管理后台（2026-12 改版草图）：一行「管理后台 [员工 46 | 部门 8 | 团队 6]」，右边一个按钮（添加员工 / 新建部门 / 新建团队）；下面三张数字卡片，再下面是分页内容。
 * 分页记在地址里。/admin 是员工（老链接 ?tab=employees 也是），?tab=departments 是部门，?tab=teams 是团队，?tab=storage 是空间（ADR-0029），?tab=stickers 是贴纸编辑（ADR-0032）；别的 tab 值当作员工。
 * 新人不能自己申请，都在员工页由管理员添加（以前的「申请」页去掉了）
 */
export function AdminPage() {
  const { t } = useTranslation()
  const [params] = useSearchParams()
  const asked = params.get('tab')
  const tab: Tab = TABS.find((x) => x === asked) ?? 'employees'
  const counts: Record<Tab, number | undefined> = {
    employees: useEmployees().data?.length,
    departments: useDepartments().data?.length,
    teams: useAdminTeams().data?.length,
    storage: undefined,
    stickers: undefined,
  }
  const [adding, setAdding] = useState(false)
  const [creating, setCreating] = useState(false)
  const company = useMe().data?.companyName
  return (
    <div className="page admin-page">
      <header className="admin-head">
        <h1 className="page-title">{t('admin.title')}</h1>
        <div className="admin-tabs" role="tablist" aria-label={t('admin.tabs')}>
          {TABS.map((x) => (
            <Link
              key={x}
              to={x === 'employees' ? '/admin' : `/admin?tab=${x}`}
              role="tab"
              id={`admin-tab-${x}`}
              aria-selected={tab === x}
              aria-controls="admin-panel"
              replace
            >
              {t(`admin.tab.${x}`)}
              {counts[x] !== undefined && (
                <span className="admin-tab-count" aria-hidden="true">
                  {counts[x]}
                </span>
              )}
            </Link>
          ))}
        </div>
        {/* 每个分页右上角都有一个同样大小的按钮，切换时标题和下面的内容不跳 */}
        <Button className="admin-add" style={tab === 'storage' || tab === 'stickers' ? { visibility: 'hidden' } : undefined} onClick={() => (tab === 'employees' ? setAdding(true) : setCreating(true))}>
          <PlusIcon width={16} height={16} />
          {/* 手机上三个分页加按钮一行放不下：只留 +，字给读屏念 */}
          <span className="admin-add-label">
            {tab === 'teams' ? t('admin.teams.create') : tab === 'departments' ? t('admin.departments.create') : t('admin.employees.add')}
          </span>
        </Button>
      </header>
      {/* 管的是哪家公司（线上原来就有这一行；超级管理员在几家公司之间来回时尤其要看清） */}
      {company && <p className="page-lead admin-lead">{t('admin.lead', { company })}</p>}
      <AdminStats />
      <div id="admin-panel" role="tabpanel" aria-labelledby={`admin-tab-${tab}`}>
        {tab === 'stickers' ? (
          <StickersTab />
        ) : tab === 'storage' ? (
          <StorageTab />
        ) : tab === 'teams' ? (
          <TeamsTab creating={creating} onCreating={setCreating} />
        ) : tab === 'departments' ? (
          <DepartmentsTab creating={creating} onCreating={setCreating} />
        ) : (
          <EmployeesTab adding={adding} onAdding={setAdding} />
        )}
      </div>
    </div>
  )
}
