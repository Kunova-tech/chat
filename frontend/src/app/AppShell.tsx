import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, NavLink, Outlet, useMatch, useNavigate, useParams } from 'react-router'
import { useMe } from '../api/account'
import { useActivityUnread } from '../api/activity'
import { useReportTimeZone } from '../api/calendar'
import { useTeams } from '../api/teams'
import { ActivitySidebar } from '../activity/ActivityPage'
import type { Team } from '../api/types'
import { CallView } from '../calls/CallView'
import { IncomingCall } from '../calls/IncomingCall'
import { ConnectionBanner } from '../chat/ConnectionBanner'
import { UpdateBanner } from './UpdateBanner'
import { ChatList, NEW_CHAT_EVENT } from '../chat/ConversationList'
import { SettingsSidebar } from '../settings/SettingsSidebar'
import { SidebarHeading } from './SidebarHeading'
import { NewChatDialog } from '../chat/NewChatDialog'
import { useRealtime } from '../chat/useRealtime'
import { BellIcon, BuildingIcon, CalendarIcon, ChatIcon, PencilIcon, ShieldIcon, SidebarToggleIcon, UsersIcon } from '../ui/icons'
import { readStored, writeStored } from '../lib/storage'
import { RailMe, RailSignOut } from './RailMenu'
import { useAccountPreferences } from '../lib/accountPreferences'
import { TeamsSidebar } from '../teams/TeamsSidebar'
import { usePushSubscriptionRefresh } from '../notifications/push'
import { hasDesktopTitleBar } from '../desktop/DesktopTitleBar'
import { useDesktopIntegration } from '../desktop/useDesktopIntegration'
import { useNativeIntegration } from '../native/useNativeIntegration'
import { MobileShell } from './mobile/MobileShell'
import { useMobileShell } from './mobile/useMobileShell'
import { RailBadge } from './RailBadge'
import { TopBar } from './TopBar'
import { useTopSearchHere } from './topSearch'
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
  // 「设置」只管设置的几页；管理后台、「公司」是单独的页（竖栏上进），不带设置左栏
  const inSettings = useMatch('/settings/*') !== null
  const teams = useTeams()
  const current = teams.data?.find((team) => team.id === teamId)
  useRealtime()
  useAccountPreferences()
  usePushSubscriptionRefresh()
  useDesktopIntegration(teams.data ?? [])
  useNativeIntegration()
  useReportTimeZone()
  const navigate = useNavigate()
  const mobile = useMobileShell()

  // 进了应用，整页不滚，只让里面的内容区滚（见 base.css 的 html.app-page）：
  // 电脑上个人资料页不会再被绝对定位的东西撑出一截空白；iPhone 主屏幕版不会整页回弹、抢走内容区的滑动
  useEffect(() => {
    document.documentElement.classList.add('app-page')
    return () => document.documentElement.classList.remove('app-page')
  }, [])

  // Ctrl+K / ⌘K：到搜索页（搜所有聊天和频道）。电脑宽度时聊天、团队里顶部有搜索框（网页版是 TopBar，桌面版是标题栏），
  // 由它自己处理（把光标放进框里）；日历、动态、设置这些页没有框，也到搜索页。搜索页自己处理
  const topSearch = useTopSearchHere()
  const onSearchPage = useMatch('/search') !== null
  useEffect(() => {
    if (onSearchPage || (!mobile && topSearch)) return
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        navigate('/search')
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [navigate, mobile, topSearch, onSearchPage])

  // 竖栏最上面的按钮收起 / 展开中间一栏（聊天列表、团队列表……），记在本机，下次打开还是那样
  const [collapsed, setCollapsed] = useState(() => readStored(SIDEBAR_COLLAPSED_KEY) === '1')
  const toggleSidebar = () => {
    writeStored(SIDEBAR_COLLAPSED_KEY, collapsed ? '0' : '1')
    setCollapsed(!collapsed)
  }
  const pageHasSidebar = inActivity || inChats || inTeams || inSettings
  const hasSidebar = pageHasSidebar && !collapsed
  const webTopBar = !hasDesktopTitleBar && topSearch
  return (
    <>
      {mobile ? (
        // 手机（窄屏且不是桌面版）：换成 Teams 手机版那样的外框
        <MobileShell teams={teams.data ?? []} current={current} />
      ) : (
        // 网页版顶栏只在有搜索框的页（聊天、团队）画；别的页整条不要，内容顶上去（桌面版的标题栏是窗口的一部分，一直在）
        <div className={`app${hasSidebar ? '' : ' app-no-team'}${webTopBar ? ' has-topbar' : hasDesktopTitleBar ? '' : ' no-topbar'}`}>
          {webTopBar && <TopBar />}
          <Rail
            teams={teams.data ?? []}
            inActivity={inActivity}
            inChats={inChats}
            inTeams={inTeams}
            inCalendar={inCalendar}
            sidebar={pageHasSidebar ? { collapsed, toggle: toggleSidebar } : undefined}
          />
          {hasSidebar && inActivity && <ActivitySidebar />}
          {hasSidebar && inChats && <ChatsSidebar />}
          {hasSidebar && inTeams && <TeamsSidebar />}
          {hasSidebar && inSettings && <SettingsSidebar />}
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

const SIDEBAR_COLLAPSED_KEY = 'chat.sidebarCollapsed'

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
  sidebar,
}: {
  teams: Team[]
  inActivity: boolean
  inChats: boolean
  inTeams: boolean
  inCalendar: boolean
  /** 这一页有中间一栏时才有：竖栏最上面画收起 / 展开按钮 */
  sidebar?: { collapsed: boolean; toggle: () => void }
}) {
  const { t } = useTranslation()
  const unread = useRailUnread(teams)
  const activity = useActivityUnread()
  const me = useMe().data
  const admin = me?.role === 'superadmin'
  const platformAdmin = me?.platformAdmin === true
  const inAdmin = useMatch('/admin/*') !== null
  const inPlatform = useMatch('/platform/*') !== null
  const [newChat, setNewChat] = useState(false)
  // 聊天页空着时中间的「新聊天」也打开这里的框
  useEffect(() => {
    const onNew = () => setNewChat(true)
    window.addEventListener(NEW_CHAT_EVENT, onNew)
    return () => window.removeEventListener(NEW_CHAT_EVENT, onNew)
  }, [])
  // 竖栏上的一列应用
  // 顺序和改版草图一样：聊天、团队、日历、动态；设置在最下面
  const apps: RailApp[] = [
    { key: 'chats', to: '/chat', label: t('chats.title'), icon: <ChatIcon />, current: inChats, unread: unread.chats },
    // 「团队」：管理员一直有；员工要被加进团队才有
    ...(admin || teams.length > 0
      ? [
          {
            key: 'teams',
            to: '/teams',
            label: t('teams.title'),
            icon: <UsersIcon />,
            current: inTeams,
            unread: Object.values(unread.teams).reduce((sum, n) => sum + n, 0),
          },
        ]
      : []),
    { key: 'calendar', to: '/calendar', label: t('calendar.title'), icon: <CalendarIcon />, current: inCalendar, unread: 0 },
    { key: 'activity', to: '/activity', label: t('activity.title'), icon: <BellIcon />, current: inActivity, unread: activity },
    // 管理员：「管理」照旧在竖栏上（改版前就在这里），设置左栏里也能进
    ...(admin ? [{ key: 'admin', to: '/admin', label: t('admin.rail'), icon: <ShieldIcon />, current: inAdmin, unread: 0 }] : []),
    // 「公司」：只有超级管理员有，放在管理后台下面
    ...(platformAdmin
      ? [{ key: 'platform', to: '/platform', label: t('platform.rail'), icon: <BuildingIcon />, current: inPlatform, unread: 0 }]
      : []),
  ]
  return (
    <nav className="rail" aria-label={t('teams.rail')}>
      {/* 「新聊天」按钮在聊天列表标题旁边（发 NEW_CHAT_EVENT），框放在这里，哪一页都能打开 */}
      <NewChatDialog key="new-chat" open={newChat} onClose={() => setNewChat(false)} />
      {/* 最上面：收起 / 展开中间一栏。没有中间一栏的页（日历、管理……）留一个空位，下面的图标不上下跳 */}
      {sidebar ? (
        <button
          type="button"
          className="rail-tile rail-toggle"
          title={sidebar.collapsed ? t('teams.expandSidebar') : t('teams.collapseSidebar')}
          aria-label={sidebar.collapsed ? t('teams.expandSidebar') : t('teams.collapseSidebar')}
          aria-expanded={!sidebar.collapsed}
          onClick={sidebar.toggle}
        >
          <SidebarToggleIcon />
        </button>
      ) : (
        <span className="rail-tile rail-toggle-space" aria-hidden="true" />
      )}
      <ul className="rail-apps">
        {apps.map((app) => (
          <li key={app.key}>
            <Link
              to={app.to}
              className={`rail-tile${app.current ? ' is-current' : ''}`}
              aria-current={app.current ? 'page' : undefined}
              title={app.label}
              aria-label={app.unread ? `${app.label}${t('chat.unreadSuffix')}` : app.label}
            >
              {app.icon}
              <RailBadge count={app.unread} />
            </Link>
          </li>
        ))}
      </ul>
      {/* 最下面：退出登录、自己的头像（点了进设置），和改版前一样 */}
      <div className="rail-bottom">
        <RailSignOut />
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

/** 中间一栏的大标题（草图：「聊天」「团队」…），右边可以放一个按钮 */
/** 「聊天」的侧栏：标题「聊天」，旁边是「新聊天」（一个按钮管私聊和建群），下面是私聊和小群 */
function ChatsSidebar() {
  const { t } = useTranslation()
  return (
    <aside className="sidebar" aria-label={t('chats.title')}>
      <SidebarHeading title={t('chats.title')}>
        <button
          type="button"
          className="icon-button icon-button-small sidebar-heading-action"
          title={t('chats.new')}
          aria-label={t('chats.new')}
          onClick={() => window.dispatchEvent(new Event(NEW_CHAT_EVENT))}
        >
          <PencilIcon />
        </button>
      </SidebarHeading>
      <ChatList />
    </aside>
  )
}
