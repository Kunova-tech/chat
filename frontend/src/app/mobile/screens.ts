/** more 不在底部标签栏里：点右上角自己的头像进，顶部栏和标签栏照样在 */
export type MobileTab = 'activity' | 'chats' | 'work' | 'teams' | 'calendar' | 'more'

/**
 * 手机上每个地址是哪种画面：
 * tab：底部标签栏的一页，顶部是头像、标题、搜索；
 * sub：从别处点进来的页面，顶部是返回和标题，没有标签栏（back 是直接打开时的默认去处，有上一页就后退）；
 * conversation：会话整屏，顶部栏和标签栏都不要（会话自己有头部）
 */
export type MobileScreen =
  | { kind: 'tab'; tab: MobileTab; titleKey: string }
  | { kind: 'sub'; titleKey: string; back: string; searchSlot?: boolean }
  | { kind: 'conversation' }

export function mobileScreen(pathname: string): MobileScreen {
  // 从动态点开的会话（/activity/c/:id、/activity/t/:teamId/c/:id）也是整屏，返回回到动态
  if (/^\/(chat|t\/[^/]+|activity|activity\/t\/[^/]+)\/c\/[^/]+/.test(pathname)) return { kind: 'conversation' }
  // 聊天页右上角的铃铛进来的
  if (pathname.startsWith('/updates')) return { kind: 'sub', titleKey: 'releases.bell', back: '/chat' }
  if (pathname.startsWith('/activity')) return { kind: 'tab', tab: 'activity', titleKey: 'mobile.tabs.activity' }
  if (pathname.startsWith('/teams')) return { kind: 'tab', tab: 'teams', titleKey: 'mobile.tabs.teams' }
  if (pathname.startsWith('/work')) return { kind: 'tab', tab: 'work', titleKey: 'work.title' }
  if (pathname.startsWith('/calendar')) return { kind: 'tab', tab: 'calendar', titleKey: 'mobile.tabs.calendar' }
  if (pathname.startsWith('/more')) return { kind: 'tab', tab: 'more', titleKey: 'mobile.tabs.more' }
  // 搜索、设置（通知、免打扰）、关于都是从别处点进来的子页面：顶部是返回，没有标签栏
  if (pathname.startsWith('/search')) return { kind: 'sub', titleKey: 'search.title', back: '/chat', searchSlot: true }
  if (pathname.startsWith('/settings/profile')) return { kind: 'sub', titleKey: 'profile.title', back: '/more' }
  if (pathname.startsWith('/settings/appearance')) return { kind: 'sub', titleKey: 'appearance.title', back: '/more' }
  if (pathname.startsWith('/settings/notifications')) return { kind: 'sub', titleKey: 'settings.notifications', back: '/more' }
  if (pathname.startsWith('/settings/about')) return { kind: 'sub', titleKey: 'settings.about', back: '/more' }
  if (/^\/t\/[^/]+\/manage/.test(pathname)) return { kind: 'sub', titleKey: 'teams.manage', back: '/teams' }
  if (/^\/t\/[^/]+\/members/.test(pathname)) return { kind: 'sub', titleKey: 'teams.nav.members', back: '/teams' }
  if (pathname.startsWith('/share')) return { kind: 'sub', titleKey: 'share.title', back: '/chat' }
  // 「文件」从「更多」进来
  if (pathname.startsWith('/files')) return { kind: 'sub', titleKey: 'files.title', back: '/more' }
  if (pathname.startsWith('/admin')) return { kind: 'sub', titleKey: 'admin.title', back: '/more' }
  // 一家公司的页面返回所有公司
  if (pathname.startsWith('/platform/c/')) return { kind: 'sub', titleKey: 'platform.title', back: '/admin?tab=companies' }
  if (pathname.startsWith('/platform')) return { kind: 'sub', titleKey: 'platform.title', back: '/more' }
  return { kind: 'tab', tab: 'chats', titleKey: 'mobile.tabs.chats' }
}
