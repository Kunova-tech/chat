import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { useMembers } from '../api/teams'
import { formatDate } from '../lib/format'
import { Avatar } from '../ui/Avatar'
import { useCurrentTeam } from './useCurrentTeam'

export function TeamHome() {
  const { t, i18n } = useTranslation()
  const team = useCurrentTeam()!
  const members = useMembers(team.id)
  const recent = [...(members.data ?? [])].sort((a, b) => b.joinedAt.localeCompare(a.joinedAt)).slice(0, 5)
  const isAdmin = team.role === 'admin'

  return (
    <div className="page">
      <h1 className="page-title page-title-xl">{t('teams.home.welcome', { name: team.name })}</h1>
      <p className="page-lead">{isAdmin ? t('teams.home.adminLead') : t('teams.home.memberLead')}</p>
      {isAdmin && (
        <Link to={`/t/${team.id}/invites`} className="btn btn-primary">
          {t('teams.home.invite')}
        </Link>
      )}

      <section className="section">
        <h2 className="section-title">{t('teams.home.recent')}</h2>
        <ul className="people">
          {recent.map((m) => (
            <li key={m.userId} className="person">
              <Avatar name={m.displayName} seed={m.userId} size={40} />
              <div>
                <p className="person-name">{m.displayName}</p>
                <p className="person-meta">
                  {t('teams.home.joinedMeta', { role: t(`teams.role.${m.role}`), date: formatDate(m.joinedAt, i18n.language) })}
                </p>
              </div>
            </li>
          ))}
        </ul>
      </section>
    </div>
  )
}
