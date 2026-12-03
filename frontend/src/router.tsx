import type { RouteObject } from 'react-router'
import { AppShell } from './app/AppShell'
import { GuestOnly, HomeRedirect, RequireAuth } from './app/guards'
import { ChatHome } from './chat/ChatHome'
import { ConversationPage } from './chat/ConversationPage'
import { CheckEmailPage } from './auth/CheckEmailPage'
import { ConsentPage } from './auth/ConsentPage'
import { ForgotPasswordPage } from './auth/ForgotPasswordPage'
import { LoginPage } from './auth/LoginPage'
import { PrivacyPage } from './auth/PrivacyPage'
import { RegisterPage } from './auth/RegisterPage'
import { ResetPasswordPage } from './auth/ResetPasswordPage'
import { VerifyEmailPage } from './auth/VerifyEmailPage'
import { CreateTeamPage } from './teams/CreateTeamPage'
import { InvitesPage } from './teams/InvitesPage'
import { JoinPage } from './teams/JoinPage'
import { MembersPage } from './teams/MembersPage'
import { TeamGate } from './teams/TeamGate'
import { ProfilePage } from './profile/ProfilePage'
import { SearchPage } from './search/SearchPage'
import { WelcomePage } from './teams/WelcomePage'

export const routes: RouteObject[] = [
  { path: '/login', element: <GuestOnly><LoginPage /></GuestOnly> },
  { path: '/register', element: <GuestOnly><RegisterPage /></GuestOnly> },
  { path: '/check-email', element: <CheckEmailPage /> },
  { path: '/verify-email', element: <VerifyEmailPage /> },
  { path: '/forgot-password', element: <ForgotPasswordPage /> },
  { path: '/reset-password', element: <ResetPasswordPage /> },
  { path: '/privacy', element: <PrivacyPage /> },
  { path: '/invite/:token', element: <JoinPage /> },
  { path: '/consent', element: <RequireAuth><ConsentPage /></RequireAuth> },
  { path: '/', element: <RequireAuth><HomeRedirect /></RequireAuth> },
  {
    element: <RequireAuth><AppShell /></RequireAuth>,
    children: [
      { path: '/teams/new', element: <CreateTeamPage /> },
      { path: '/profile', element: <ProfilePage /> },
      { path: '/welcome', element: <WelcomePage /> },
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
]
