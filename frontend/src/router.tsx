import { Suspense } from 'react'
import { Navigate, type RouteObject } from 'react-router'
import { AppShell } from './app/AppShell'
import { AdminPage, PlatformPage, WorkPage } from './app/lazyPages'
import { RootLayout } from './app/RootLayout'
import { GuestOnly, HomeRedirect, RequireAdminConsole, RequireAuth, RequirePlatformAdmin, RequireSuperadmin } from './app/guards'
import { ActivityPage } from './activity/ActivityPage'
import { OldReleasesRedirect, ReleasesPage } from './releases/ReleasesPage'
import { CalendarPage } from './calendar/CalendarPage'
import { ChatHome } from './chat/ChatHome'
import { ChatsPage } from './chat/ChatsPage'
import { ConversationPage } from './chat/ConversationPage'
import { ChannelInfoPage } from './chat/ChannelInfoPage'
import { GroupInfoPage } from './chat/GroupInfoPage'
import { ConsentPage } from './auth/ConsentPage'
import { FirstPasswordPage } from './auth/FirstPasswordPage'
import { ForgotPasswordPage } from './auth/ForgotPasswordPage'
import { LoginPage } from './auth/LoginPage'
import { PrivacyPage } from './auth/PrivacyPage'
import { ResetPasswordPage } from './auth/ResetPasswordPage'
import { SetPasswordPage } from './auth/SetPasswordPage'
import { FilesHome, FilesPage } from './files/FilesPage'
import { OpenedChatFile, OpenedDriveFile } from './files/OpenedFilePage'
import { ManageTeamPage } from './teams/ManageTeamPage'
import { MembersPage } from './teams/MembersPage'
import { TeamGate } from './teams/TeamGate'
import { TeamsPage } from './teams/TeamsPage'
import { MorePage } from './app/mobile/MorePage'
import { OldProfileRedirect, SettingsPage } from './settings/SettingsPage'
import { OldTeamSearch, SearchPage } from './search/SearchPage'
import { SharePage } from './native/SharePage'


// 所有页面都包在 RootLayout 里：桌面版在顶部加标题栏
export const routes: RouteObject[] = [
  {
    element: <RootLayout />,
    children: [
      { path: '/login', element: <GuestOnly><LoginPage /></GuestOnly> },
      // 以前的申请页：新人不能自己申请了（管理员添加），老链接去登录页
      { path: '/join', element: <Navigate to="/login" replace /> },
      { path: '/join/:code', element: <Navigate to="/login" replace /> },
      { path: '/forgot-password', element: <ForgotPasswordPage /> },
      { path: '/reset-password', element: <ResetPasswordPage /> },
      { path: '/privacy', element: <PrivacyPage /> },
      // 团队邀请链接已经没有了（团队由管理员管），旧链接打开时去首页
      { path: '/invite/:token', element: <Navigate to="/" replace /> },
      { path: '/consent', element: <RequireAuth><ConsentPage /></RequireAuth> },
      { path: '/change-password', element: <RequireAuth><FirstPasswordPage /></RequireAuth> },
      { path: '/set-password', element: <SetPasswordPage /> },
      // 一个文件占一整个标签页、窗口（ADR-0043），没有外框
      { path: '/open/file/:itemId', element: <RequireAuth><OpenedDriveFile /></RequireAuth> },
      { path: '/open/chat/:conversationId/:seq/:fileId', element: <RequireAuth><OpenedChatFile /></RequireAuth> },
      { path: '/', element: <RequireAuth><HomeRedirect /></RequireAuth> },
      {
        element: <RequireAuth><AppShell /></RequireAuth>,
        children: [
          // 「动态」：左栏是动态列表，点开一条后右边是那个会话（频道和聊天用同一个会话页，地址不同）
          { path: '/activity', element: <ActivityPage /> },
          // 所有的更新内容（铃铛里「看全部更新」、手机上点铃铛、「关于」里点版本、点通知）；以前在「动态」里，旧地址跳过去
          { path: '/updates', element: <ReleasesPage /> },
          { path: '/activity/updates', element: <OldReleasesRedirect /> },
          { path: '/activity/c/:conversationId', element: <ConversationPage /> },
          { path: '/activity/t/:teamId/c/:conversationId', element: <ConversationPage /> },
          { path: '/chat', element: <ChatsPage /> },
          { path: '/chat/c/:conversationId', element: <ConversationPage /> },
          { path: '/chat/c/:conversationId/info', element: <GroupInfoPage /> },
          { path: '/search', element: <SearchPage /> },
          // 「团队」应用：手机是底部「团队」标签的页面；电脑上左边栏是团队列表，这里是还没打开频道时的空白
          { path: '/teams', element: <TeamsPage /> },
          { path: '/calendar', element: <CalendarPage /> },
          // 「工作」：AIOS 派的工作（ADR-0044）。?item=<id> 打开一项，通知点开就是
          { path: '/work', element: <Suspense fallback={null}><WorkPage /></Suspense> },
          // 「文件」：只有存进来的文件（我的文件、共享给我、团队文件），聊天里发的在各个聊天自己的「文件」里。
          // /files 和以前汇总聊天文件的那些地址（收到的、我发的、按同事看……）都去「我的文件」
          { path: '/files/*', element: <FilesHome /> },
          { path: '/files/starred', element: <FilesPage view="starred" /> },
          // 个人网盘（第二期，ADR-0027）：我的文件、某个文件夹、共享给我、回收站
          { path: '/files/drive', element: <FilesPage view="drive" /> },
          { path: '/files/drive/:folderId', element: <FilesPage view="drive" /> },
          { path: '/files/shared', element: <FilesPage view="shared" /> },
          { path: '/files/team/:teamId', element: <FilesPage view="team" /> },
          { path: '/files/channel/:channelId', element: <FilesPage view="channel" /> },
          { path: '/files/trash', element: <FilesPage view="trash" /> },
          // 手机上点自己的头像进来，底部没有这一格
          { path: '/more', element: <MorePage /> },
          // 设置：点头像进来。电脑上四块在同一页（/settings/<哪一块> 滚到那一块）；手机上一块一页，从「更多」进
          { path: '/settings', element: <SettingsPage /> },
          { path: '/settings/profile', element: <SettingsPage part="profile" /> },
          { path: '/settings/appearance', element: <SettingsPage part="appearance" /> },
          { path: '/settings/notifications', element: <SettingsPage part="notifications" /> },
          { path: '/settings/about', element: <SettingsPage part="about" /> },
          // 以前的地址
          { path: '/settings/quiet', element: <Navigate to="/settings/notifications" replace /> },
          { path: '/about', element: <Navigate to="/settings/about" replace /> },
          { path: '/profile', element: <OldProfileRedirect /> },
          // 安卓 App：别的 App 分享进来时选个会话
          { path: '/share', element: <SharePage /> },
          { path: '/admin', element: <RequireAdminConsole><Suspense fallback={null}><AdminPage /></Suspense></RequireAdminConsole> },
          // 超级管理员的「公司」页：开公司、停用公司、管各家公司的管理员（看不到员工和聊天）
          { path: '/platform', element: <RequirePlatformAdmin><Suspense fallback={null}><PlatformPage /></Suspense></RequirePlatformAdmin> },
          { path: '/platform/c/:companyId', element: <RequirePlatformAdmin><Suspense fallback={null}><PlatformPage /></Suspense></RequirePlatformAdmin> },
          // 管理团队：管理员不一定是成员，所以不走 TeamGate，自己按管理员的团队列表找
          { path: '/t/:teamId/manage', element: <RequireSuperadmin><ManageTeamPage /></RequireSuperadmin> },
          {
            path: '/t/:teamId',
            element: <TeamGate />,
            children: [
              { index: true, element: <ChatHome /> },
              { path: 'c/:conversationId', element: <ConversationPage /> },
              // 管理频道（设置、成员）：整页，左上角返回回到频道
              { path: 'c/:conversationId/info', element: <ChannelInfoPage /> },
              { path: 'search', element: <OldTeamSearch /> },
              { path: 'members', element: <MembersPage /> },
            ],
          },
        ],
      },
      { path: '*', element: <RequireAuth><HomeRedirect /></RequireAuth> },
    ],
  },
]
