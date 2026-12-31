import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, NavLink, Outlet, useMatch, useNavigate, useParams } from 'react-router'
import { useMe } from '../api/account'
import { useActivityUnread } from '../api/activity'
import { useReportTimeZone } from '../api/calendar'
import { useTeams } from '../api/teams'
import { useWorkSummary } from '../api/work'
import { ActivitySidebar } from '../activity/ActivityPage'
import type { Team } from '../api/types'
import { CallGate } from '../calls/CallGate'
import { IncomingCall } from '../calls/IncomingCall'
import { ConnectionBanner } from '../chat/ConnectionBanner'
import { UpdateCard } from './UpdateCard'
import { ChatList, NEW_CHAT_EVENT } from '../chat/ConversationList'
import { useRefreshWhenClosed } from '../files/apart'
import { FilesSidebar } from '../files/FilesSidebar'
import { SidebarHeading } from './SidebarHeading'
import { NewChatDialog } from '../chat/NewChatDialog'
import { useRealtime } from '../chat/useRealtime'
import { useWarmOfficeLater } from '../chat/warmOffice'
import { useShotSuggestions } from '../chat/useShotSuggestions'
import { AtIcon, CalendarIcon, ChatIcon, ListChecksIcon, FolderIcon, ShieldIcon, UsersIcon } from '../ui/icons'
import { RailBell } from '../releases/RailBell'
import { setRailInShell, useRailCollapsed } from './railCollapse'
import { RailMe, RailSignOut, RailToggle } from './RailMenu'
import { useAccountPreferences } from '../lib/accountPreferences'
import { TeamsSidebar } from '../teams/TeamsSidebar'
import { usePushSubscriptionRefresh } from '../notifications/push'
import { useCloseReadNotices } from '../notifications/closeNotices'
import { useWarmConversation } from '../chat/useWarmConversation'
import { useAppBadge } from '../notifications/appBadge'
import { IosPushBanner } from '../notifications/IosPushBanner'
import { hasDesktopTitleBar } from '../desktop/DesktopTitleBar'
import { useDesktopIntegration } from '../desktop/useDesktopIntegration'
import { DownloadsButton } from '../desktop/DownloadsButton'
import { hasDownloads, useDownloadsSync } from '../desktop/downloads'
import { useNativeIntegration } from '../native/useNativeIntegration'
import { MobileShell } from './mobile/MobileShell'
import { useMobileShell } from './mobile/useMobileShell'
import { RailBadge } from './RailBadge'
import { TopBar } from './TopBar'
import { useTopSearchHere } from './topSearch'
import { useRailUnread } from './useRailUnread'
import '../styles/app.css'
import '../styles/chat.css'
import '../styles/wallpaper.css'
import { useMarkAppReady } from '../native/appReady'
import { OfflineEditsNote } from './OfflineEditsNote'

/**
 * 进入应用后的布局（和 Teams 一样）：最左边一栏是一列应用（动态、聊天、团队、日历），中间是动态列表、聊天列表或团队列表（点开是频道），右边是内容。
 * 个人资料、管理后台、搜索这些页面没有中间那一栏
 */
export function AppShell() {
  const { t } = useTranslation()
  useMarkAppReady()
  const { teamId } = useParams()
  const inChats = useMatch('/chat/*') !== null
  // 「动态」应用：/activity 和它下面打开的会话（/activity/t/:teamId/c/:id 里也有 teamId，不算团队）
  const inActivity = useMatch('/activity/*') !== null
  // 「团队」应用：/teams 和 /t/:teamId/* 都算
  const onTeamsPage = useMatch('/teams') !== null
  // 「文件」：存进来的文件。/files/team/:teamId（团队文件）里也有 teamId，不算团队
  const inFiles = useMatch('/files/*') !== null
  const inTeams = !inActivity && !inFiles && (onTeamsPage || teamId !== undefined)
  const inCalendar = useMatch('/calendar') !== null
  const inWork = useMatch('/work') !== null
  const teams = useTeams()
  const current = inFiles ? undefined : teams.data?.find((team) => team.id === teamId)
  useRealtime()
  useAccountPreferences()
  usePushSubscriptionRefresh(useMe().data?.id)
  useCloseReadNotices()
  useWarmConversation()
  useDesktopIntegration(teams.data ?? [])
  useDownloadsSync(useMe().data?.id)
  useNativeIntegration()
  useShotSuggestions()
  // 主屏幕图标上的未读数（iPhone 从主屏幕打开的网页等）：和竖栏「聊天」「团队」的数字加起来一样
  const railUnread = useRailUnread(teams.data ?? [])
  useAppBadge(railUnread.chats + Object.values(railUnread.teams).reduce((sum, n) => sum + n, 0))
  useReportTimeZone()
  useRefreshWhenClosed()
  const navigate = useNavigate()
  const mobile = useMobileShell()
  useWarmOfficeLater(!mobile)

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

  // 左上角的按钮收起 / 展开最左边的竖栏（和 Teams 一样）：收起后只剩这个按钮，图标那一列让出来给列表和内容，记在本机
  // 桌面版按钮在标题栏左上角（替换标志），告诉标题栏现在在电脑版外框里
  const railCollapsed = useRailCollapsed()
  useEffect(() => {
    if (mobile) return
    setRailInShell(true)
    return () => setRailInShell(false)
  }, [mobile])
  const hasSidebar = inActivity || inChats || inTeams || inFiles
  const webTopBar = !hasDesktopTitleBar && topSearch
  return (
    <>
      {mobile ? (
        // 手机（窄屏且不是桌面版）：换成 Teams 手机版那样的外框
        <MobileShell teams={teams.data ?? []} current={current} />
      ) : (
        // 网页版顶栏只在有搜索框的页（聊天、团队）画；别的页整条不要，内容顶上去（桌面版的标题栏是窗口的一部分，一直在）
        <div
          className={`app${hasSidebar ? '' : ' app-no-team'}${webTopBar ? ' has-topbar' : hasDesktopTitleBar ? '' : ' no-topbar'}${
            railCollapsed ? ' rail-collapsed' : ''
          }${hasDesktopTitleBar ? ' desktop-titlebar' : ''}${!hasSidebar && !inCalendar ? ' rail-no-heading' : ''}`}
        >
          {webTopBar && <TopBar />}
          <Rail
            teams={teams.data ?? []}
            inActivity={inActivity}
            inChats={inChats}
            inTeams={inTeams}
            inCalendar={inCalendar}
            inWork={inWork}
            inFiles={inFiles}
            collapsed={railCollapsed}
          />
          {inActivity && <ActivitySidebar />}
          {inChats && <ChatsSidebar />}
          {inTeams && <TeamsSidebar />}
          {inFiles && <FilesSidebar />}
          <main className="app-main" id="main">
            <ConnectionBanner />
            <IosPushBanner />
            {current && !inActivity && <TeamTabs team={current} />}
            <Outlet context={current} />
          </main>
          <UpdateCard />
          <IncomingCall />
          <span className="visually-hidden" aria-live="polite">
            {(inActivity ? t('activity.title') : current?.name) ?? (inChats ? t('chats.title') : inTeams ? t('teams.title') : inCalendar ? t('calendar.title') : inWork ? t('work.title') : inFiles ? t('files.title') : '')}
          </span>
        </div>
      )}
      {/* 通话界面挂在两种外框外面：窗口拉宽拉窄、换外框时通话不断线 */}
      <CallGate />
      <OfflineEditsNote />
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
  inWork,
  inFiles,
  collapsed,
}: {
  teams: Team[]
  inActivity: boolean
  inChats: boolean
  inTeams: boolean
  inCalendar: boolean
  inWork: boolean
  inFiles: boolean
  /** 竖栏收起来了：只画最上面的按钮 */
  collapsed: boolean
}) {
  const { t } = useTranslation()
  const unread = useRailUnread(teams)
  const activity = useActivityUnread()
  const work = useWorkSummary()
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
  // 顺序和改版草图一样：聊天、团队、日历、动态、文件；设置在最下面。「工作」在聊天下面，有 AIOS 账号的人才有（ADR-0044）
  const apps: RailApp[] = [
    { key: 'chats', to: '/chat', label: t('chats.title'), icon: <ChatIcon />, current: inChats, unread: unread.chats },
    ...(work.enabled ? [{ key: 'work', to: '/work', label: t('work.title'), icon: <ListChecksIcon />, current: inWork, unread: work.unread }] : []),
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
    { key: 'activity', to: '/activity', label: t('activity.title'), icon: <AtIcon />, current: inActivity, unread: activity },
    { key: 'files', to: '/files', label: t('files.title'), icon: <FolderIcon />, current: inFiles, unread: 0 },
    // 管理员和超级管理员：「管理」（超级管理员的「所有公司」也在里面）
    ...(admin || platformAdmin
      ? [{ key: 'admin', to: '/admin', label: t('admin.rail'), icon: <ShieldIcon />, current: inAdmin || inPlatform, unread: 0 }]
      : []),
  ]
  return (
    <nav className="rail" aria-label={t('teams.rail')}>
      {/* 「新聊天」按钮在聊天列表搜索框旁边（发 NEW_CHAT_EVENT），框放在这里，哪一页都能打开 */}
      <NewChatDialog key="new-chat" open={newChat} onClose={() => setNewChat(false)} />
      {/* 最上面：收起 / 展开竖栏自己。收起后只剩这个按钮，在左上角。桌面版这个按钮在标题栏里，这里不画 */}
      {!hasDesktopTitleBar && <RailToggle className="rail-tile rail-toggle" />}
      {!collapsed && (
        <>
          <RailApps apps={apps} />
          {/* 最下面：更新通知的铃铛、退出登录、自己的头像（点了进设置），和改版前一样 */}
          <div className="rail-bottom">
            {/* Mac 没有自己画的标题栏，下载按钮放这里；Windows 在标题栏右边 */}
            {hasDownloads && !hasDesktopTitleBar && <DownloadsButton place="rail" />}
            <RailBell />
            <RailSignOut />
            <RailMe />
          </div>
        </>
      )}
    </nav>
  )
}

function RailApps({ apps }: { apps: RailApp[] }) {
  const { t } = useTranslation()
  return (
    <ul className="rail-apps">
      {apps.map((app) => (
        <li key={app.key}>
          <Link
            to={app.to}
            className={`rail-tile${app.current ? ' is-current' : ''}`}
            aria-current={app.current ? 'page' : undefined}
            data-tip={app.label}
            aria-label={app.unread ? `${app.label}${t('chat.unreadSuffix')}` : app.label}
          >
            {app.icon}
            <RailBadge count={app.unread} />
          </Link>
        </li>
      ))}
    </ul>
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

/** 「聊天」的侧栏：搜索框（右边是「新聊天」的笔，一个按钮管私聊和建群）、筛选，下面是私聊和小群 */
function ChatsSidebar() {
  const { t } = useTranslation()
  return (
    <aside className="sidebar" aria-label={t('chats.title')}>
      <SidebarHeading title={t('chats.title')} />
      <ChatList />
    </aside>
  )
}
