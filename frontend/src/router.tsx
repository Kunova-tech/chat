import { Navigate, type RouteObject } from 'react-router'
import { AppShell } from './app/AppShell'
import { RootLayout } from './app/RootLayout'
import { GuestOnly, HomeRedirect, RequireAuth, RequireSuperadmin } from './app/guards'
import { AdminPage } from './admin/AdminPage'
import { ChatHome } from './chat/ChatHome'
import { ChatsPage } from './chat/ChatsPage'
import { ConversationPage } from './chat/ConversationPage'
import { ApplyPage } from './auth/ApplyPage'
import { ConsentPage } from './auth/ConsentPage'
import { ForgotPasswordPage } from './auth/ForgotPasswordPage'
import { LoginPage } from './auth/LoginPage'
import { PrivacyPage } from './auth/PrivacyPage'
import { ResetPasswordPage } from './auth/ResetPasswordPage'
import { SetPasswordPage } from './auth/SetPasswordPage'
import { MembersPage } from './teams/MembersPage'
import { TeamGate } from './teams/TeamGate'
import { TeamsPage } from './teams/TeamsPage'
import { MorePage } from './app/mobile/MorePage'
import { NotificationsPage } from './app/mobile/NotificationsPage'
import { ProfilePage } from './profile/ProfilePage'
import { OldTeamSearch, SearchPage } from './search/SearchPage'
import { SharePage } from './native/SharePage'

// 所有页面都包在 RootLayout 里：桌面版在顶部加标题栏
export const routes: RouteObject[] = [
  {
    element: <RootLayout />,
    children: [
      { path: '/login', element: <GuestOnly><LoginPage /></GuestOnly> },
      { path: '/join', element: <GuestOnly><ApplyPage /></GuestOnly> },
      { path: '/join/:code', element: <Navigate to="/join" replace /> },
      { path: '/forgot-password', element: <ForgotPasswordPage /> },
      { path: '/reset-password', element: <ResetPasswordPage /> },
      { path: '/privacy', element: <PrivacyPage /> },
      // 团队邀请链接已经没有了（团队由管理员管），旧链接打开时去首页
      { path: '/invite/:token', element: <Navigate to="/" replace /> },
      { path: '/consent', element: <RequireAuth><ConsentPage /></RequireAuth> },
      { path: '/set-password', element: <SetPasswordPage /> },
      { path: '/', element: <RequireAuth><HomeRedirect /></RequireAuth> },
      {
        element: <RequireAuth><AppShell /></RequireAuth>,
        children: [
          { path: '/chat', element: <ChatsPage /> },
          { path: '/chat/c/:conversationId', element: <ConversationPage /> },
          { path: '/search', element: <SearchPage /> },
          // 只有手机外框里有（底部「团队」标签），电脑上跳回「聊天」
          { path: '/teams', element: <TeamsPage /> },
          { path: '/more', element: <MorePage /> },
          { path: '/settings/notifications', element: <NotificationsPage /> },
          { path: '/profile', element: <ProfilePage /> },
          // 安卓 App：别的 App 分享进来时选个会话
          { path: '/share', element: <SharePage /> },
          { path: '/admin', element: <RequireSuperadmin><AdminPage /></RequireSuperadmin> },
          {
            path: '/t/:teamId',
            element: <TeamGate />,
            children: [
              { index: true, element: <ChatHome /> },
              { path: 'c/:conversationId', element: <ConversationPage /> },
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
