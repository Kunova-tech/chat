import type { RouteObject } from 'react-router'
import { AppShell } from './app/AppShell'
import { RootLayout } from './app/RootLayout'
import { GuestOnly, HomeRedirect, RequireAuth, RequirePlatformAdmin, RequireSuperadmin } from './app/guards'
import { AdminPage } from './admin/AdminPage'
import { PlatformPage } from './platform/PlatformPage'
import { ChatHome } from './chat/ChatHome'
import { ConversationPage } from './chat/ConversationPage'
import { ApplyPage } from './auth/ApplyPage'
import { ConsentPage } from './auth/ConsentPage'
import { FindCompanyPage } from './auth/FindCompanyPage'
import { ForgotPasswordPage } from './auth/ForgotPasswordPage'
import { LoginPage } from './auth/LoginPage'
import { PrivacyPage } from './auth/PrivacyPage'
import { ResetPasswordPage } from './auth/ResetPasswordPage'
import { SetPasswordPage } from './auth/SetPasswordPage'
import { CreateTeamPage } from './teams/CreateTeamPage'
import { InvitesPage } from './teams/InvitesPage'
import { JoinPage } from './teams/JoinPage'
import { MembersPage } from './teams/MembersPage'
import { TeamGate } from './teams/TeamGate'
import { ProfilePage } from './profile/ProfilePage'
import { SearchPage } from './search/SearchPage'
import { WelcomePage } from './teams/WelcomePage'

// 所有页面都包在 RootLayout 里：桌面版在顶部加标题栏
export const routes: RouteObject[] = [
  {
    element: <RootLayout />,
    children: [
      { path: '/login', element: <GuestOnly><LoginPage /></GuestOnly> },
      { path: '/join', element: <GuestOnly><FindCompanyPage /></GuestOnly> },
      { path: '/join/:code', element: <GuestOnly><ApplyPage /></GuestOnly> },
      { path: '/forgot-password', element: <ForgotPasswordPage /> },
      { path: '/reset-password', element: <ResetPasswordPage /> },
      { path: '/privacy', element: <PrivacyPage /> },
      { path: '/invite/:token', element: <JoinPage /> },
      { path: '/consent', element: <RequireAuth><ConsentPage /></RequireAuth> },
      { path: '/set-password', element: <RequireAuth><SetPasswordPage /></RequireAuth> },
      { path: '/', element: <RequireAuth><HomeRedirect /></RequireAuth> },
      {
        element: <RequireAuth><AppShell /></RequireAuth>,
        children: [
          { path: '/teams/new', element: <CreateTeamPage /> },
          { path: '/profile', element: <ProfilePage /> },
          { path: '/welcome', element: <WelcomePage /> },
          { path: '/admin', element: <RequireSuperadmin><AdminPage /></RequireSuperadmin> },
          { path: '/platform', element: <RequirePlatformAdmin><PlatformPage /></RequirePlatformAdmin> },
          {
            path: '/t/:teamId',
            element: <TeamGate />,
            children: [
              { index: true, element: <ChatHome /> },
              { path: 'c/:conversationId', element: <ConversationPage /> },
              { path: 'search', element: <SearchPage /> },
              { path: 'members', element: <MembersPage /> },
              { path: 'invites', element: <InvitesPage /> },
            ],
          },
        ],
      },
      { path: '*', element: <RequireAuth><HomeRedirect /></RequireAuth> },
    ],
  },
]
