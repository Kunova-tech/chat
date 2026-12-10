import { useTranslation } from 'react-i18next'
import { Link, useSearchParams } from 'react-router'
import { useMe } from '../api/account'
import { DepartmentsTab } from './DepartmentsTab'
import { EmployeesTab } from './EmployeesTab'
import { TeamsTab } from './TeamsTab'
import '../styles/admin.css'

const TABS = ['employees', 'departments', 'teams'] as const
type Tab = (typeof TABS)[number]

/**
 * 管理后台：分页记在地址里。/admin 是员工（老链接 ?tab=employees 也是），?tab=departments 是部门，?tab=teams 是团队；别的 tab 值当作员工。
 * 新人不能自己申请，都在员工页由管理员添加（以前的「申请」页去掉了）
 */
export function AdminPage() {
  const { t } = useTranslation()
  const me = useMe().data!
  const [params] = useSearchParams()
  const asked = params.get('tab')
  const tab: Tab = TABS.find((x) => x === asked) ?? 'employees'
  return (
    <div className="page admin-page">
      <h1 className="page-title">{t('admin.title')}</h1>
      <p className="page-lead">{t('admin.lead', { company: me.companyName })}</p>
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
          </Link>
        ))}
      </div>
      <div id="admin-panel" role="tabpanel" aria-labelledby={`admin-tab-${tab}`}>
        {tab === 'teams' ? <TeamsTab /> : tab === 'departments' ? <DepartmentsTab /> : <EmployeesTab />}
      </div>
    </div>
  )
}
