import { useEffect, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, NavLink, Outlet, useMatch, useNavigate, useParams } from 'react-router'
import { useActivityUnread } from '../api/activity'
import { useTeams } from '../api/teams'
import { ActivitySidebar } from '../activity/ActivityPage'
import type { Team } from '../api/types'
import { CallView } from '../calls/CallView'
import { IncomingCall } from '../calls/IncomingCall'
import { ConnectionBanner } from '../chat/ConnectionBanner'
import { UpdateBanner } from './UpdateBanner'
import { ChatList } from '../chat/ConversationList'
import { useRealtime } from '../chat/useRealtime'
import { BellIcon, CalendarIcon, ChatIcon, SearchIcon, UsersIcon } from '../ui/icons'
import { LogoMark } from '../ui/Logo'
import { useAccountPreferences } from '../lib/accountPreferences'
import { TeamsSidebar } from '../teams/TeamsSidebar'
import { usePushSubscriptionRefresh } from '../notifications/push'
import { hasDesktopTitleBar } from '../desktop/DesktopTitleBar'
import { useDesktopIntegration } from '../desktop/useDesktopIntegration'
import { useNativeIntegration } from '../native/useNativeIntegration'
import { MobileShell } from './mobile/MobileShell'
import { useMobileShell } from './mobile/useMobileShell'
import { RailBadge } from './RailBadge'
import { RailMe } from './RailMenu'
import { useRailUnread } from './useRailUnread'
import '../styles/app.css'
import '../styles/chat.css'

/**
 * 进入应用后的布局（和 Teams 一样）：最左边一栏是一列应用（动态、聊天、团队、日历），中间是动态列表、聊天列表或团队列表（点开是频道），右边是内容。
 * 个人资料、管理后台、搜索这些页面没有中间那一栏
 */
export function AppShell() {
  const { t } = useTranslation()
  const { teamId } = useParams()
  const inChats = useMatch('/chat/*') !== null
  // 「动态」应用：/activity 和它下面打开的会话（/activity/t/:teamId/c/:id 里也有 teamId，不算团队）
  const inActivity = useMatch('/activity/*') !== null
  // 「团队」应用：/teams 和 /t/:teamId/* 都算
  const onTeamsPage = useMatch('/teams') !== null
  const inTeams = !inActivity && (onTeamsPage || teamId !== undefined)
  const inCalendar = useMatch('/calendar') !== null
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

  const hasSidebar = inActivity || inChats || inTeams
  return (
    <>
      {mobile ? (
        // 手机（窄屏且不是桌面版）：换成 Teams 手机版那样的外框
        <MobileShell teams={teams.data ?? []} current={current} />
      ) : (
        <div className={`app${hasSidebar ? '' : ' app-no-team'}`}>
          <Rail teams={teams.data ?? []} inActivity={inActivity} inChats={inChats} inTeams={inTeams} inCalendar={inCalendar} />
          {inActivity && <ActivitySidebar />}
          {inChats && <ChatsSidebar />}
          {inTeams && <TeamsSidebar />}
          <main className="app-main" id="main">
            <UpdateBanner />
            <ConnectionBanner />
            {current && !inActivity && <TeamTabs team={current} />}
            <Outlet context={current} />
          </main>
          <IncomingCall />
          <span className="visually-hidden" aria-live="polite">
            {(inActivity ? t('activity.title') : current?.name) ?? (inChats ? t('chats.title') : inTeams ? t('teams.title') : inCalendar ? t('calendar.title') : '')}
          </span>
        </div>
      )}
      {/* 通话界面挂在两种外框外面：窗口拉宽拉窄、换外框时通话不断线 */}
      <CallView />
    </>
  )
}

interface RailApp {
  key: string
  to: string
  label: string
  icon: ReactNode
  current: boolean
  unread: number
}

function Rail({
  teams,
  inActivity,
  inChats,
  inTeams,
  inCalendar,
}: {
  teams: Team[]
  inActivity: boolean
  inChats: boolean
  inTeams: boolean
  inCalendar: boolean
}) {
  const { t } = useTranslation()
  const unread = useRailUnread(teams)
  const activity = useActivityUnread()
  // 竖栏上的一列应用
  const apps: RailApp[] = [
    { key: 'activity', to: '/activity', label: t('activity.title'), icon: <BellIcon />, current: inActivity, unread: activity },
    { key: 'chats', to: '/chat', label: t('chats.title'), icon: <ChatIcon />, current: inChats, unread: unread.chats },
    {
      key: 'teams',
      to: '/teams',
      label: t('teams.title'),
      icon: <UsersIcon />,
      current: inTeams,
      unread: Object.values(unread.teams).reduce((sum, n) => sum + n, 0),
    },
    { key: 'calendar', to: '/calendar', label: t('calendar.title'), icon: <CalendarIcon />, current: inCalendar, unread: 0 },
  ]
  return (
    <nav className="rail" aria-label={t('teams.rail')}>
      <Link to="/" className="rail-logo" aria-label={t('app.name')}>
        <LogoMark size={30} />
      </Link>
      <ul className="rail-apps">
        {apps.map((app) => (
          <li key={app.key}>
            <Link
              to={app.to}
              className={`rail-tile${app.current ? ' is-current' : ''}`}
              aria-current={app.current ? 'page' : undefined}
              title={app.label}
              aria-label={app.unread ? `${app.label}${t('chat.unreadSuffix')}` : undefined}
            >
              {app.icon}
              <span className="rail-tile-label">{app.label}</span>
              <RailBadge count={app.unread} />
            </Link>
          </li>
        ))}
      </ul>
      <div className="rail-bottom">
        {!hasDesktopTitleBar && (
          <Link to="/search" className="icon-button" title={`${t('search.title')} (Ctrl+K)`} aria-label={t('search.title')}>
            <SearchIcon />
          </Link>
        )}
        <RailMe />
      </div>
    </nav>
  )
}

/** 手机上侧栏隐藏，团队导航改成内容顶部的一排标签。打开某个频道时不显示，让聊天占满屏幕 */
function TeamTabs({ team }: { team: Team }) {
  const { t } = useTranslation()
  const inConversation = useMatch('/t/:teamId/c/:conversationId')
  const managing = useMatch('/t/:teamId/manage')
  const base = `/t/${team.id}`
  if (inConversation || managing) return null
  return (
    <nav className="team-tabs" aria-label={team.name}>
      <NavLink to={base} end>
        {t('teams.nav.channels')}
      </NavLink>
      <NavLink to={`${base}/members`}>{t('teams.nav.members')}</NavLink>
    </nav>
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
