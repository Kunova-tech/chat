import { useTranslation } from 'react-i18next'
import { Link, useSearchParams } from 'react-router'
import { useMe } from '../api/account'
import { ApplicationsTab } from './ApplicationsTab'
import { EmployeesTab } from './EmployeesTab'
import '../styles/admin.css'

/** 管理后台：两个分页记在地址里。/admin 是申请，/admin?tab=employees 是员工；别的 tab 值当作申请 */
export function AdminPage() {
  const { t } = useTranslation()
  const me = useMe().data!
  const [params] = useSearchParams()
  const tab = params.get('tab') === 'employees' ? 'employees' : 'applications'
  return (
    <div className="page admin-page">
      <h1 className="page-title">{t('admin.title')}</h1>
      <p className="page-lead">{t('admin.lead', { company: me.companyName })}</p>
      <div className="admin-tabs" role="tablist" aria-label={t('admin.tabs')}>
        <Link
          to="/admin"
          role="tab"
          id="admin-tab-applications"
          aria-selected={tab === 'applications'}
          aria-controls="admin-panel"
          replace
        >
          {t('admin.tab.applications')}
        </Link>
        <Link
          to="/admin?tab=employees"
          role="tab"
          id="admin-tab-employees"
          aria-selected={tab === 'employees'}
          aria-controls="admin-panel"
          replace
        >
          {t('admin.tab.employees')}
        </Link>
      </div>
      <div id="admin-panel" role="tabpanel" aria-labelledby={`admin-tab-${tab}`}>
        {tab === 'employees' ? <EmployeesTab /> : <ApplicationsTab />}
      </div>
    </div>
  )
}
