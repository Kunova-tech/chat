import { Suspense } from 'react'
import { Navigate, type RouteObject } from 'react-router'
import { AppShell } from './app/AppShell'
import { AdminPage, PlatformPage } from './app/lazyPages'
import { RootLayout } from './app/RootLayout'
import { GuestOnly, HomeRedirect, RequireAdminConsole, RequireAuth, RequirePlatformAdmin, RequireSuperadmin } from './app/guards'
import { ActivityPage } from './activity/ActivityPage'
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
import { FilesPage } from './files/FilesPage'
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
      { path: '/', element: <RequireAuth><HomeRedirect /></RequireAuth> },
      {
        element: <RequireAuth><AppShell /></RequireAuth>,
        children: [
          // 「动态」：左栏是动态列表，点开一条后右边是那个会话（频道和聊天用同一个会话页，地址不同）
          { path: '/activity', element: <ActivityPage /> },
          { path: '/activity/c/:conversationId', element: <ConversationPage /> },
          { path: '/activity/t/:teamId/c/:conversationId', element: <ConversationPage /> },
          { path: '/chat', element: <ChatsPage /> },
          { path: '/chat/c/:conversationId', element: <ConversationPage /> },
          { path: '/chat/c/:conversationId/info', element: <GroupInfoPage /> },
          { path: '/search', element: <SearchPage /> },
          // 「团队」应用：手机是底部「团队」标签的页面；电脑上左边栏是团队列表，这里是还没打开频道时的空白
          { path: '/teams', element: <TeamsPage /> },
          { path: '/calendar', element: <CalendarPage /> },
          // 「文件」：所有聊天和频道里发过的文件（电脑上左栏是 FilesSidebar）
          { path: '/files', element: <FilesPage view="home" /> },
          { path: '/files/received', element: <FilesPage view="received" /> },
          { path: '/files/mine', element: <FilesPage view="mine" /> },
          { path: '/files/starred', element: <FilesPage view="starred" /> },
          { path: '/files/images', element: <FilesPage view="images" /> },
          { path: '/files/videos', element: <FilesPage view="videos" /> },
          // 以前的「图片和视频」
          { path: '/files/media', element: <Navigate to="/files/images" replace /> },
          // 个人网盘（第二期，ADR-0027）：我的文件、某个文件夹、共享给我、回收站
          { path: '/files/drive', element: <FilesPage view="drive" /> },
          { path: '/files/drive/:folderId', element: <FilesPage view="drive" /> },
          { path: '/files/shared', element: <FilesPage view="shared" /> },
          { path: '/files/team/:teamId', element: <FilesPage view="team" /> },
          { path: '/files/channel/:channelId', element: <FilesPage view="channel" /> },
          { path: '/files/trash', element: <FilesPage view="trash" /> },
          { path: '/files/people', element: <FilesPage view="people" /> },
          { path: '/files/people/:userId', element: <FilesPage view="person" /> },
          { path: '/files/chats', element: <FilesPage view="chats" /> },
          { path: '/files/chats/:conversationId', element: <FilesPage view="chat" /> },
          { path: '/more', element: <MorePage /> },
          // 设置：点头像进来，三个分页「个人资料｜通知｜关于」（免打扰在通知里）
          { path: '/settings', element: <Navigate to="/settings/profile" replace /> },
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
