import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, NavLink, Outlet, useMatch, useNavigate, useParams } from 'react-router'
import { useLogout, useMe } from '../api/account'
import { useTeams } from '../api/teams'
import type { Team } from '../api/types'
import { teamInitials } from '../lib/format'
import { Avatar } from '../ui/Avatar'
import { CallView } from '../calls/CallView'
import { IncomingCall } from '../calls/IncomingCall'
import { ConnectionBanner } from '../chat/ConnectionBanner'
import { UpdateBanner } from './UpdateBanner'
import { ChatList, ConversationList } from '../chat/ConversationList'
import { useRealtime } from '../chat/useRealtime'
import { ChatIcon, LogOutIcon, SearchIcon, ShieldIcon, UsersIcon } from '../ui/icons'
import { LogoMark } from '../ui/Logo'
import { useAccountPreferences } from '../lib/accountPreferences'
import { LanguageMenu, ThemeToggle } from '../ui/Preferences'
import { usePushSubscriptionRefresh } from '../notifications/push'
import { hasDesktopTitleBar } from '../desktop/DesktopTitleBar'
import { useDesktopIntegration } from '../desktop/useDesktopIntegration'
import { useNativeIntegration } from '../native/useNativeIntegration'
import { MobileShell } from './mobile/MobileShell'
import { useMobileShell } from './mobile/useMobileShell'
import { RailBadge } from './RailBadge'
import { useRailUnread } from './useRailUnread'
import '../styles/app.css'
import '../styles/chat.css'

/**
 * 进入应用后的布局（和 Teams 一样）：最左边一栏是「聊天」和我所在的团队，中间是聊天列表或团队的频道，右边是内容。
 * 个人资料、管理后台、搜索这些页面没有中间那一栏
 */
export function AppShell() {
  const { t } = useTranslation()
  const { teamId } = useParams()
  const inChats = useMatch('/chat/*') !== null
  const teams = useTeams()
  const current = teams.data?.find((team) => team.id === teamId)
  useRealtime()
  useAccountPreferences()
  usePushSubscriptionRefresh()
  useDesktopIntegration(teams.data ?? [])
  useNativeIntegration()
  const navigate = useNavigate()
  const mobile = useMobileShell()

  // Ctrl+K / ⌘K：到搜索页（搜所有聊天和频道）。桌面版顶部有搜索框，由它自己处理（把光标放进框里）
  useEffect(() => {
    if (hasDesktopTitleBar) return
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        navigate('/search')
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [navigate])

  const hasSidebar = inChats || current !== undefined
  return (
    <>
      {mobile ? (
        // 手机（窄屏且不是桌面版）：换成 Teams 手机版那样的外框
        <MobileShell teams={teams.data ?? []} current={current} />
      ) : (
        <div className={`app${hasSidebar ? '' : ' app-no-team'}`}>
          <Rail teams={teams.data ?? []} currentId={teamId} inChats={inChats} />
          {inChats && <ChatsSidebar />}
          {current && <TeamSidebar team={current} />}
          <main className="app-main" id="main">
            <UpdateBanner />
            <ConnectionBanner />
            {current && <TeamTabs team={current} />}
            <Outlet context={current} />
          </main>
          <IncomingCall />
          <span className="visually-hidden" aria-live="polite">
            {current?.name ?? (inChats ? t('chats.title') : '')}
          </span>
        </div>
      )}
      {/* 通话界面挂在两种外框外面：窗口拉宽拉窄、换外框时通话不断线 */}
      <CallView />
    </>
  )
}

function Rail({ teams, currentId, inChats }: { teams: Team[]; currentId?: string; inChats: boolean }) {
  const { t } = useTranslation()
  const me = useMe()
  const logout = useLogout()
  const navigate = useNavigate()
  const onAdmin = useMatch('/admin') !== null
  const unread = useRailUnread(teams)
  const isAdmin = me.data?.role === 'superadmin'
  return (
    <nav className="rail" aria-label={t('teams.rail')}>
      <Link to="/" className="rail-logo" aria-label={t('app.name')}>
        <LogoMark size={30} />
      </Link>
      <Link
        to="/chat"
        className={`rail-tile rail-chats${inChats ? ' is-current' : ''}`}
        aria-current={inChats ? 'page' : undefined}
        title={t('chats.title')}
        aria-label={unread.chats ? `${t('chats.title')}${t('chat.unreadSuffix')}` : undefined}
      >
        <ChatIcon />
        <span className="rail-tile-label">{t('chats.title')}</span>
        <RailBadge count={unread.chats} />
      </Link>
      <ul className="rail-teams" aria-label={t('teams.myTeams')}>
        {teams.map((team) => (
          <li key={team.id}>
            <Link
              to={`/t/${team.id}`}
              className={`rail-tile${team.id === currentId ? ' is-current' : ''}`}
              aria-current={team.id === currentId ? 'page' : undefined}
              aria-label={unread.teams[team.id] ? `${team.name}${t('chat.unreadSuffix')}` : team.name}
              title={team.name}
            >
              {teamInitials(team.name)}
              <RailBadge count={unread.teams[team.id] ?? 0} />
            </Link>
          </li>
        ))}
        {isAdmin && (
          <li>
            <Link to="/admin?tab=teams" className="rail-tile rail-add" title={t('teams.manage')} aria-label={t('teams.manage')}>
              <UsersIcon />
            </Link>
          </li>
        )}
      </ul>
      <div className="rail-bottom">
        {!hasDesktopTitleBar && (
          <Link to="/search" className="icon-button" title={`${t('search.title')} (Ctrl+K)`} aria-label={t('search.title')}>
            <SearchIcon />
          </Link>
        )}
        {isAdmin && (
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

/** 手机上侧栏隐藏，团队导航改成内容顶部的一排标签。打开某个频道时不显示，让聊天占满屏幕 */
function TeamTabs({ team }: { team: Team }) {
  const { t } = useTranslation()
  const inConversation = useMatch('/t/:teamId/c/:conversationId')
  const base = `/t/${team.id}`
  if (inConversation) return null
  return (
    <nav className="team-tabs" aria-label={team.name}>
      <NavLink to={base} end>
        {t('teams.nav.channels')}
      </NavLink>
      <NavLink to={`${base}/members`}>{t('teams.nav.members')}</NavLink>
    </nav>
  )
}

/** 团队的侧栏：只有频道和成员 */
function TeamSidebar({ team }: { team: Team }) {
  const { t } = useTranslation()
  return (
    <aside className="sidebar">
      <div className="sidebar-head">
        <h1 className="sidebar-team">{team.name}</h1>
        <p className="sidebar-meta">
          {t('teams.sidebarMeta', { role: t(`teams.role.${team.role ?? 'member'}`), count: team.memberCount })}
        </p>
      </div>
      <nav className="sidebar-nav" aria-label={team.name}>
        <NavLink to={`/t/${team.id}/members`} className="nav-item">
          <UsersIcon />
          {t('teams.nav.members')}
        </NavLink>
      </nav>
      <ConversationList team={team} />
    </aside>
  )
}

/** 「聊天」的侧栏：私聊和小群，顶上「新聊天」 */
function ChatsSidebar() {
  const { t } = useTranslation()
  return (
    <aside className="sidebar">
      <div className="sidebar-head">
        <h1 className="sidebar-team">{t('chats.title')}</h1>
        <p className="sidebar-meta">{t('chats.lead')}</p>
      </div>
      <ChatList listenForNew />
    </aside>
  )
}
