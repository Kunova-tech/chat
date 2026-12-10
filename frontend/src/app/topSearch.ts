import { useMatch } from 'react-router'

/** 顶上的搜索框（网页版顶栏、桌面版标题栏）只在聊天和团队（频道）里放，日历、动态、管理、设置这些页不放 */
export function useTopSearchHere() {
  const inChats = useMatch('/chat/*') !== null
  const inTeam = useMatch('/t/:teamId/*') !== null
  const onTeams = useMatch('/teams') !== null
  return inChats || inTeam || onTeams
}
