import { useTranslation } from 'react-i18next'
import { Link, useSearchParams } from 'react-router'
import { useMe } from '../api/account'
import { ApplicationsTab } from './ApplicationsTab'
import { EmployeesTab } from './EmployeesTab'
import { TeamsTab } from './TeamsTab'
import '../styles/admin.css'

const TABS = ['applications', 'employees', 'teams'] as const
type Tab = (typeof TABS)[number]

/** 管理后台：分页记在地址里。/admin 是申请，?tab=employees 是员工，?tab=teams 是团队；别的 tab 值当作申请 */
export function AdminPage() {
  const { t } = useTranslation()
  const me = useMe().data!
  const [params] = useSearchParams()
  const asked = params.get('tab')
  const tab: Tab = TABS.find((x) => x === asked) ?? 'applications'
  return (
    <div className="page admin-page">
      <h1 className="page-title">{t('admin.title')}</h1>
      <p className="page-lead">{t('admin.lead', { company: me.companyName })}</p>
      <div className="admin-tabs" role="tablist" aria-label={t('admin.tabs')}>
        {TABS.map((x) => (
          <Link
            key={x}
            to={x === 'applications' ? '/admin' : `/admin?tab=${x}`}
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
        {tab === 'employees' ? <EmployeesTab /> : tab === 'teams' ? <TeamsTab /> : <ApplicationsTab />}
      </div>
    </div>
  )
}
