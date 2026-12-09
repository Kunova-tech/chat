import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { NavLink, useParams } from 'react-router'
import { useMe } from '../api/account'
import { useConversations } from '../api/conversations'
import { useTeams } from '../api/teams'
import type { Team } from '../api/types'
import { SidebarHeading } from '../app/SidebarHeading'
import { RailBadge } from '../app/RailBadge'
import { HashIcon, SearchIcon } from '../ui/icons'
import { CreateTeamButton } from './CreateTeamButton'
import { TeamList } from './TeamList'

/**
 * 电脑「团队」应用的左边栏（2026-12 改版草图）：标题「团队」、「找频道」搜索框，
 * 下面是我所在的所有团队（团队名、人数，点开是频道），最下面管理员有「创建团队」。
 * 搜索框里打了字：不再按团队分组，直接列出名字里有这几个字的频道
 */
export function TeamsSidebar() {
  const { t } = useTranslation()
  const { teamId } = useParams()
  const teams = useTeams()
  const admin = useMe().data?.role === 'superadmin'
  const list = teams.data ?? []
  const [query, setQuery] = useState('')
  const q = query.trim().toLowerCase()

  return (
    <aside className="sidebar sidebar-teams" aria-label={t('teams.title')}>
      <SidebarHeading title={t('teams.title')} />
      <label className="sidebar-find">
        <SearchIcon aria-hidden="true" />
        <input
          type="search"
          value={query}
          placeholder={t('teams.findChannel')}
          aria-label={t('teams.findChannel')}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => e.key === 'Escape' && setQuery('')}
        />
      </label>
      <div className="sidebar-teams-list">
        {teams.isSuccess && list.length === 0 && (
          <p className="sidebar-teams-none">{t(admin ? 'mobile.teams.noneAdmin' : 'mobile.teams.none')}</p>
        )}
        {q ? <ChannelMatches teams={list} q={q} /> : <TeamList teams={list} variant="desktop" focus={teamId} />}
      </div>
      {admin && (
        <div className="sidebar-foot">
          <CreateTeamButton />
        </div>
      )}
    </aside>
  )
}

/** 「找频道」的结果：所有团队里名字对得上的频道，后面写是哪个团队的 */
function ChannelMatches({ teams, q }: { teams: Team[]; q: string }) {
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
        <HashIcon aria-hidden="true" />
        <span className="name-clip">{c.name}</span>
        <span className="channel-match-team name-clip">{team.name}</span>
        <RailBadge count={c.unreadCount} />
      </NavLink>
    </li>
  ))
}
