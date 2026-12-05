import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, NavLink, Outlet, useMatch, useNavigate, useParams } from 'react-router'
import { useLogout, useMe } from '../api/account'
import { useTeams } from '../api/teams'
import type { Team } from '../api/types'
import { teamInitials } from '../lib/format'
import { Avatar } from '../ui/Avatar'
import { ConnectionBanner } from '../chat/ConnectionBanner'
import { ConversationList } from '../chat/ConversationList'
import { useRealtime } from '../chat/useRealtime'
import { LinkIcon, LogOutIcon, PlatformIcon, PlusIcon, SearchIcon, ShieldIcon, UsersIcon } from '../ui/icons'
import { LogoMark } from '../ui/Logo'
import { useAccountPreferences } from '../lib/accountPreferences'
import { LanguageMenu, ThemeToggle } from '../ui/Preferences'
import { usePushSubscriptionRefresh } from '../notifications/push'
import { hasDesktopTitleBar } from '../desktop/DesktopTitleBar'
import { useDesktopIntegration } from '../desktop/useDesktopIntegration'
import '../styles/app.css'
import '../styles/chat.css'

/** 进入应用后的布局：最左边团队栏，中间团队导航，右边内容（和 Teams 一样）。 */
export function AppShell() {
  const { t } = useTranslation()
  const { teamId } = useParams()
  const teams = useTeams()
  const current = teams.data?.find((team) => team.id === teamId)
  useRealtime()
  useAccountPreferences()
  usePushSubscriptionRefresh()
  useDesktopIntegration(teams.data ?? [])
  const navigate = useNavigate()

  // Ctrl+K / ⌘K：到当前团队的搜索页。桌面版顶部有搜索框，由它自己处理（把光标放进框里）
  useEffect(() => {
    if (!current || hasDesktopTitleBar) return
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        navigate(`/t/${current.id}/search`)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [current, navigate])

  return (
    <div className={`app${current ? '' : ' app-no-team'}`}>
      <TeamRail teams={teams.data ?? []} currentId={teamId} />
      {current && <TeamSidebar team={current} />}
      <main className="app-main" id="main">
        <ConnectionBanner />
        {current && <TeamTabs team={current} />}
        <Outlet context={current} />
      </main>
      <span className="visually-hidden" aria-live="polite">
        {current?.name ?? t('teams.createTitle')}
      </span>
    </div>
  )
}

function TeamRail({ teams, currentId }: { teams: Team[]; currentId?: string }) {
  const { t } = useTranslation()
  const me = useMe()
  const logout = useLogout()
  const navigate = useNavigate()
  const onAdmin = useMatch('/admin') !== null
  const onPlatform = useMatch('/platform') !== null
  return (
    <nav className="rail" aria-label={t('teams.rail')}>
      <Link to="/" className="rail-logo" aria-label={t('app.name')}>
        <LogoMark size={30} />
      </Link>
      <ul className="rail-teams">
        {teams.map((team) => (
          <li key={team.id}>
            <Link
              to={`/t/${team.id}`}
              className={`rail-tile${team.id === currentId ? ' is-current' : ''}`}
              aria-current={team.id === currentId ? 'page' : undefined}
              title={team.name}
            >
              {teamInitials(team.name)}
              <span className="visually-hidden">{team.name}</span>
            </Link>
          </li>
        ))}
        <li>
          <Link to="/teams/new" className="rail-tile rail-add" title={t('teams.create')}>
            <PlusIcon />
            <span className="visually-hidden">{t('teams.create')}</span>
          </Link>
        </li>
      </ul>
      <div className="rail-bottom">
        {me.data?.role === 'superadmin' && (
          <Link
            to="/admin"
            className="icon-button"
            title={t('admin.open')}
            aria-label={t('admin.open')}
            aria-current={onAdmin ? 'page' : undefined}
          >
            <ShieldIcon />
          </Link>
        )}
        {me.data?.platformAdmin && (
          <Link
            to="/platform"
            className="icon-button"
            title={t('platform.open')}
            aria-label={t('platform.open')}
            aria-current={onPlatform ? 'page' : undefined}
          >
            <PlatformIcon />
          </Link>
        )}
        <LanguageMenu />
        <ThemeToggle />
        <button
          type="button"
          className="icon-button"
          title={t('common.signOut')}
          aria-label={t('common.signOut')}
          onClick={() => logout.mutate(undefined, { onSettled: () => navigate('/login', { replace: true }) })}
        >
          <LogOutIcon />
        </button>
        {me.data && (
          <Link to="/profile" className="rail-me" title={t('profile.open', { name: me.data.displayName })}>
            <Avatar name={me.data.displayName} seed={me.data.id} size={36} src={me.data.avatarUrl} />
            <span className="visually-hidden">{t('profile.open', { name: me.data.displayName })}</span>
          </Link>
        )}
      </div>
    </nav>
  )
}

/** 手机上侧栏隐藏，团队导航改成内容顶部的一排标签。打开某个会话时不显示，让聊天占满屏幕 */
function TeamTabs({ team }: { team: Team }) {
  const { t } = useTranslation()
  const inConversation = useMatch('/t/:teamId/c/:conversationId')
  const base = `/t/${team.id}`
  if (inConversation) return null
  return (
    <nav className="team-tabs" aria-label={team.name}>
      <NavLink to={base} end>
        {t('teams.nav.chat')}
      </NavLink>
      <NavLink to={`${base}/search`}>{t('search.title')}</NavLink>
      <NavLink to={`${base}/members`}>{t('teams.nav.members')}</NavLink>
      {team.role === 'admin' && <NavLink to={`${base}/invites`}>{t('teams.nav.invites')}</NavLink>}
    </nav>
  )
}

function TeamSidebar({ team }: { team: Team }) {
  const { t } = useTranslation()
  const base = `/t/${team.id}`
  return (
    <aside className="sidebar">
      <div className="sidebar-head">
        <h1 className="sidebar-team">{team.name}</h1>
        <p className="sidebar-meta">
          {t('teams.sidebarMeta', { role: t(`teams.role.${team.role}`), count: team.memberCount })}
        </p>
      </div>
      <nav className="sidebar-nav" aria-label={team.name}>
        <NavLink to={`${base}/search`} className="nav-item" title="Ctrl+K">
          <SearchIcon />
          {t('chat.searchMessages')}
        </NavLink>
        <NavLink to={`${base}/members`} className="nav-item">
          <UsersIcon />
          {t('teams.nav.members')}
        </NavLink>
        {team.role === 'admin' && (
          <NavLink to={`${base}/invites`} className="nav-item">
            <LinkIcon />
            {t('teams.nav.invites')}
          </NavLink>
        )}
      </nav>
      <ConversationList team={team} />
    </aside>
  )
}
