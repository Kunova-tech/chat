import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { useEmployees } from '../api/admin'
import { useAdminTeams } from '../api/teams'

/**
 * 管理后台最上面的三个数字：在职员工、还没登录换密码的（临时密码还在用）、团队。
 * 点一下到对应的分页。数据和下面的列表用同一份缓存，不多发请求
 */
export function AdminStats() {
  const { t } = useTranslation()
  const employees = useEmployees().data
  const teams = useAdminTeams().data
  const active = employees?.filter((e) => e.status === 'active')
  const waiting = active?.filter((e) => !e.passwordSet)
  const stats = [
    { key: 'active', value: active?.length, to: '/admin' },
    { key: 'waiting', value: waiting?.length, to: '/admin' },
    { key: 'teams', value: teams?.length, to: '/admin?tab=teams' },
  ] as const
  return (
    <ul className="admin-stats" aria-label={t('admin.stats.label')}>
      {stats.map((s) => (
        <li key={s.key}>
          <Link to={s.to} replace className={`admin-stat${s.key === 'waiting' && s.value ? ' is-warn' : ''}`}>
            <span className="admin-stat-value">{s.value ?? '–'}</span>
            <span className="admin-stat-label">{t(`admin.stats.${s.key}`)}</span>
          </Link>
        </li>
      ))}
    </ul>
  )
}
