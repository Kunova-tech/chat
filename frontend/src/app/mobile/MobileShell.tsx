import { useRef, useState, type ReactNode, type CSSProperties } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Link, Outlet, useLocation, useNavigate } from 'react-router'
import { useMe } from '../../api/account'
import { useActivityUnread } from '../../api/activity'
import { useUnreadReleases } from '../../api/releases'
import { useWorkSummary } from '../../api/work'
import type { Team } from '../../api/types'
import { IncomingCall } from '../../calls/IncomingCall'
import { ConnectionBanner } from '../../chat/ConnectionBanner'
import { pullRefresh } from '../../chat/realtime'
import { MyPresenceDot } from '../../chat/PresencePicker'
import { Avatar } from '../../ui/Avatar'
import { NEW_CHAT_EVENT } from '../../chat/ConversationList'
import { ArrowLeftIcon, AtIcon, BellIcon, CalendarIcon, ChatIcon, ListChecksIcon, MoreIcon, SearchIcon, SquarePenIcon, UsersIcon } from '../../ui/icons'
import { RailBadge } from '../RailBadge'
import { UpdateBanner } from '../UpdateBanner'
import { IosPushBanner } from '../../notifications/IosPushBanner'
import { useRailUnread } from '../useRailUnread'
import { useNotificationSettings } from '../../notifications/sounds'
import { MeDrawer } from './MeDrawer'
import { PullToRefresh } from './PullToRefresh'
import { useViewportFitCover, useVisualViewportHeight } from './useVisualViewportHeight'
import { mobileScreen, type MobileScreen, type MobileTab } from './screens'
import { SearchSlot } from './searchSlot'
import { useScrollMemory } from './useScrollMemory'
import '../../styles/mobile.css'

/**
 * 手机外框：顶部栏（2026-12 改版草图：左边大标题，右边「新聊天」的笔（聊天页）或搜索、我的头像；聊天页标题下面一个搜索框），
 * 中间内容、底部「动态 / 聊天 / 团队 / 日历 / 更多」。
 * 打开会话时整屏，顶部栏和标签栏都不要；个人资料、成员这些子页面顶部是返回
 */
export function MobileShell({ teams, current }: { teams: Team[]; current?: Team }) {
  const { pathname } = useLocation()
  const screen = mobileScreen(pathname)
  const [menuOpen, setMenuOpen] = useState(false)
  const [searchSlot, setSearchSlot] = useState<HTMLElement | null>(null)
  const main = useRef<HTMLElement>(null)
  // 返回、切回标签时回到原来滚到的地方（会话整屏时消息列表自己滚，不管）
  useScrollMemory(main, screen.kind === 'conversation' ? null : pathname)
  useVisualViewportHeight()
  useViewportFitCover()
  const queryClient = useQueryClient()
  // 下拉刷新：聊天、团队、动态这三页（像 Teams 手机版）
  // 下拉刷新松手的「啵」：消息提示音关了就不响
  const pullSound = useNotificationSettings().data?.messageSound !== 'off'
  const pullable = screen.kind === 'tab' && (screen.tab === 'chats' || screen.tab === 'teams' || screen.tab === 'activity')

  return (
    <div className={`app app-mobile app-mobile-${screen.kind}${screen.kind === 'tab' ? ` app-mobile-${screen.tab}` : ''}`}>
      {screen.kind !== 'conversation' && <TopBar screen={screen} onOpenMenu={() => setMenuOpen(true)} searchSlot={setSearchSlot} />}
      <main className="app-main" id="main" ref={main}>
        <UpdateBanner />
        <ConnectionBanner />
        {/* 在会话里不出，免得挤掉聊天的地方：回到列表时再提示 */}
        {screen.kind === 'tab' && <IosPushBanner />}
        <SearchSlot.Provider value={searchSlot}>
          <Outlet context={current} />
        </SearchSlot.Provider>
      </main>
      <PullToRefresh scroller={main} enabled={pullable} sound={pullSound} onRefresh={() => pullRefresh(queryClient)} />
      {screen.kind === 'tab' && <TabBar teams={teams} active={screen.tab} />}
      <IncomingCall />
      <MeDrawer open={menuOpen} onClose={() => setMenuOpen(false)} />
    </div>
  )
}

function TopBar({
  screen,
  onOpenMenu,
  searchSlot,
}: {
  screen: Exclude<MobileScreen, { kind: 'conversation' }>
  onOpenMenu: () => void
  searchSlot: (el: HTMLElement | null) => void
}) {
  const { t } = useTranslation()
  const me = useMe().data
  const navigate = useNavigate()
  const { key } = useLocation()
  const chats = screen.kind === 'tab' && screen.tab === 'chats'
  const updates = useUnreadReleases()
  const meButton = (
    <button type="button" className="m-top-me" aria-label={t('mobile.openMenu')} onClick={onOpenMenu}>
      {me && <Avatar name={me.displayName} seed={me.id} size={34} src={me.avatarUrl} />}
      {me && <MyPresenceDot />}
    </button>
  )
  return (
    <header className={`m-top${screen.kind === 'tab' ? ' is-tab' : ''}`}>
      {screen.kind === 'sub' && (
        <Link
          to={screen.back}
          className="icon-button m-top-back"
          data-app-back
          aria-label={t('common.back')}
          onClick={(e) => {
            // 有上一页（从应用里点进来的）就后退，直接打开的才去默认地址
            if (key === 'default') return
            e.preventDefault()
            navigate(-1)
          }}
        >
          <ArrowLeftIcon />
        </Link>
      )}
      {/*
        * 子页面和搜索页自己有 h1（手机上画面里藏起来，标题显示在这里）。
        * 标签页（聊天、团队、动态、日历、更多）和电脑一样不画大标题（2026-12）：h1 只给读屏软件，
        * 顶上一行是搜索框，聊天页右边多更新通知的铃铛和「新聊天」的笔，最右边是自己的头像
        */}
      {screen.kind === 'tab' ? (
        <>
          <h1 className="visually-hidden">{t(screen.titleKey)}</h1>
          <Link to="/search" className="m-top-search" aria-label={t('search.title')}>
            <SearchIcon width={16} height={16} aria-hidden="true" />
            <span className="name-clip">{t('search.placeholder')}</span>
          </Link>
          <div className="m-top-actions">
            {chats && (
              // 更新通知的铃铛：电脑上在竖栏下面，手机上点了是整页
              <Link
                to="/updates"
                className="icon-button m-top-round m-top-bell"
                aria-label={updates ? t('releases.bellUnread', { n: updates }) : t('releases.bell')}
              >
                <BellIcon />
                <RailBadge count={updates} />
              </Link>
            )}
            {chats && (
              // 聊天页：「新聊天」（聊天列表接住这个事件打开选人框）
              <button
                type="button"
                className="icon-button m-top-round"
                aria-label={t('chats.new')}
                title={t('chats.new')}
                onClick={() => window.dispatchEvent(new Event(NEW_CHAT_EVENT))}
              >
                <SquarePenIcon />
              </button>
            )}
            {meButton}
          </div>
        </>
      ) : screen.searchSlot ? (
        // 搜索页：搜索框就在顶上这一行（搜索页把它的输入框放进来），点了标签页顶上的搜索框，框还在原来的地方
        <div className="m-top-slot" ref={searchSlot} />
      ) : (
        <p className="m-top-title name-clip" aria-hidden="true">
          {t(screen.titleKey)}
        </p>
      )}
    </header>
  )
}

function TabBar({ teams, active }: { teams: Team[]; active: MobileTab }) {
  const { t } = useTranslation()
  const unread = useRailUnread(teams)
  const activity = useActivityUnread()
  const work = useWorkSummary()
  const teamsUnread = Object.values(unread.teams).reduce((sum, n) => sum + n, 0)
  // 「团队」：管理员一直有；员工要被加进团队才有
  const admin = useMe().data?.role === 'superadmin'
  // 顺序和电脑竖栏一样：聊天、工作（有 AIOS 账号才有）、团队、日历、动态（电脑上还有「文件」，手机收在「更多」里）
  const tabs: { tab: MobileTab; to: string; label: string; count: number; icon: ReactNode }[] = [
    { tab: 'chats', to: '/chat', label: t('mobile.tabs.chats'), count: unread.chats, icon: <ChatIcon /> },
    ...(work.enabled ? [{ tab: 'work' as const, to: '/work', label: t('work.title'), count: work.unread, icon: <ListChecksIcon /> }] : []),
    ...(admin || teams.length > 0
      ? [{ tab: 'teams' as const, to: '/teams', label: t('mobile.tabs.teams'), count: teamsUnread, icon: <UsersIcon /> }]
      : []),
    { tab: 'calendar', to: '/calendar', label: t('mobile.tabs.calendar'), count: 0, icon: <CalendarIcon /> },
    { tab: 'activity', to: '/activity', label: t('mobile.tabs.activity'), count: activity, icon: <AtIcon /> },
    { tab: 'more', to: '/more', label: t('mobile.tabs.more'), count: 0, icon: <MoreIcon /> },
  ]
  const at = tabs.findIndex((item) => item.tab === active)
  return (
    <nav
      className="m-tabs"
      aria-label={t('mobile.tabs.label')}
      style={{ '--tab-count': tabs.length, '--tab-at': Math.max(at, 0) } as CSSProperties}
    >
      {/* 选中那格的浅紫底：只有一块，点别的格子时滑过去（像 Telegram） */}
      {at >= 0 && <span className="m-tabs-pill" aria-hidden="true" />}
      {tabs.map((item) => (
        <Link
          key={item.tab}
          to={item.to}
          // 打开会话前的团队页都算「团队」：高亮按画面算，不按地址
          className={`m-tab${active === item.tab ? ' is-active' : ''}`}
          aria-current={active === item.tab ? 'page' : undefined}
          aria-label={item.count > 0 ? `${item.label}${t('chat.unreadSuffix')}` : item.label}
        >
          <span className="m-tab-icon">
            {item.icon}
            <RailBadge count={item.count} />
          </span>
          <span className="m-tab-label">{item.label}</span>
        </Link>
      ))}
    </nav>
  )
}
