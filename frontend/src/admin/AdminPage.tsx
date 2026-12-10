import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useSearchParams } from 'react-router'
import { useMe } from '../api/account'
import { useEmployees } from '../api/admin'
import { useAdminTeams } from '../api/teams'
import { Button } from '../ui/Button'
import { PlusIcon } from '../ui/icons'
import { AdminStats } from './AdminStats'
import { EmployeesTab } from './EmployeesTab'
import { TeamsTab } from './TeamsTab'
import '../styles/admin.css'

const TABS = ['employees', 'teams'] as const
type Tab = (typeof TABS)[number]

/**
 * 管理后台（2026-12 改版草图）：一行「管理后台 [员工 46 | 团队 6]」，右边「添加员工」；下面三张数字卡片，再下面是分页内容。
 * 分页记在地址里。/admin 是员工（老链接 ?tab=employees 也是），?tab=teams 是团队；别的 tab 值当作员工。
 * 新人不能自己申请，都在员工页由管理员添加（以前的「申请」页去掉了）
 */
export function AdminPage() {
  const { t } = useTranslation()
  const [params] = useSearchParams()
  const asked = params.get('tab')
  const tab: Tab = TABS.find((x) => x === asked) ?? 'employees'
  const counts = { employees: useEmployees().data?.length, teams: useAdminTeams().data?.length }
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
        {/* 两个分页右上角都有一个同样大小的按钮，切换时标题和下面的内容不跳 */}
        <Button className="admin-add" onClick={() => (tab === 'teams' ? setCreating(true) : setAdding(true))}>
          <PlusIcon width={16} height={16} />
          {tab === 'teams' ? t('admin.teams.create') : t('admin.employees.add')}
        </Button>
      </header>
      {/* 管的是哪家公司（线上原来就有这一行；超级管理员在几家公司之间来回时尤其要看清） */}
      {company && <p className="page-lead admin-lead">{t('admin.lead', { company })}</p>}
      <AdminStats />
      <div id="admin-panel" role="tabpanel" aria-labelledby={`admin-tab-${tab}`}>
        {tab === 'teams' ? <TeamsTab creating={creating} onCreating={setCreating} /> : <EmployeesTab adding={adding} onAdding={setAdding} />}
      </div>
    </div>
  )
}
