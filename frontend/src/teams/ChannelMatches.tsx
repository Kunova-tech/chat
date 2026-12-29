import { useTranslation } from 'react-i18next'
import { NavLink } from 'react-router'
import { useConversations } from '../api/conversations'
import type { Team } from '../api/types'
import { RailBadge } from '../app/RailBadge'
import { ChannelIcon } from '../chat/ChannelIcon'

/** 「找频道」的结果：所有团队里名字对得上的频道，后面写是哪个团队的 */
export function ChannelMatches({ teams, q }: { teams: Team[]; q: string }) {
  const { t } = useTranslation()
  return (
    <ul className="channel-matches" aria-label={t('teams.findChannel')}>
      {teams.map((team) => (
        <TeamMatches key={team.id} team={team} q={q} />
      ))}
      <li className="channel-matches-none">{t('teams.noChannelMatch')}</li>
    </ul>
  )
}

function TeamMatches({ team, q }: { team: Team; q: string }) {
  const channels = (useConversations(team.id).data ?? []).filter(
    (c) => c.type === 'channel' && (c.name ?? '').toLowerCase().includes(q),
  )
  return channels.map((c) => (
    <li key={c.id}>
      <NavLink to={`/t/${team.id}/c/${c.id}`} className="channel-match">
        <span className="channel-match-icon" aria-hidden="true">
          <ChannelIcon conversation={c} />
        </span>
        <span className="name-clip">{c.name}</span>
        <span className="channel-match-team name-clip">{team.name}</span>
        <RailBadge count={c.unreadCount} />
      </NavLink>
    </li>
  ))
}
