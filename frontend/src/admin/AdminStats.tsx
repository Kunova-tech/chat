import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { useEmployees } from '../api/admin'
import { useAdminTeams } from '../api/teams'
import { useNow } from '../calendar/useNow'

/**
 * 管理后台最上面的三张卡片（2026-12 改版草图）：员工（本月新增几人）、待设密码（临时密码 72 小时内有效）、团队（平均每队几人）。
 * 点一下到对应的分页。数据和下面的列表用同一份缓存，不多发请求
 */
export function AdminStats() {
  const { t } = useTranslation()
  const now = new Date(useNow(60_000))
  const employees = useEmployees().data
  const teams = useAdminTeams().data
  const active = employees?.filter((e) => e.status === 'active')
  const waiting = active?.filter((e) => !e.passwordSet)
  const newThisMonth = active?.filter((e) => {
    const d = new Date(e.createdAt)
    return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth()
  }).length
  const perTeam = teams && teams.length > 0 ? Math.round(teams.reduce((n, x) => n + x.memberCount, 0) / teams.length) : undefined
  const stats = [
    { key: 'active', value: active?.length, to: '/admin', sub: newThisMonth ? t('admin.stats.newThisMonth', { count: newThisMonth }) : '' },
    { key: 'waiting', value: waiting?.length, to: '/admin', sub: t('admin.stats.waitingSub') },
    { key: 'teams', value: teams?.length, to: '/admin?tab=teams', sub: perTeam ? t('admin.stats.perTeam', { count: perTeam }) : '' },
  ] as const
  return (
    <ul className="admin-stats" aria-label={t('admin.stats.label')}>
      {stats.map((s) => (
        <li key={s.key}>
          <Link to={s.to} replace className={`admin-stat${s.key === 'waiting' && s.value ? ' is-warn' : ''}`}>
            <span className="admin-stat-label">{t(`admin.stats.${s.key}`)}</span>
            <span className="admin-stat-value">{s.value ?? '–'}</span>
            {s.sub && <span className="admin-stat-sub">{s.sub}</span>}
          </Link>
        </li>
      ))}
    </ul>
  )
}
