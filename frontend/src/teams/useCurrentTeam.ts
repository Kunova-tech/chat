import { useOutletContext } from 'react-router'
import type { Team } from '../api/types'

/** AppShell 通过 Outlet 传下来的当前团队 */
export const useCurrentTeam = () => useOutletContext<Team | undefined>()
