import { Navigate } from 'react-router'
import { useConversations } from '../api/conversations'
import { FullPageLoading } from '../app/FullPageLoading'
import { useCurrentTeam } from '../teams/useCurrentTeam'
import { ConversationList } from './ConversationList'
import { lastOpened } from './lastOpened'
import { MOBILE, useMediaQuery } from './useMediaQuery'

/** 团队首页：电脑上直接打开上次看的频道（没有就打开默认频道）；手机上显示频道列表 */
export function ChatHome() {
  const team = useCurrentTeam()!
  const mobile = useMediaQuery(MOBILE)
  const conversations = useConversations(team.id)

  if (mobile) {
    return (
      <div className="chat-home-mobile">
        <ConversationList team={team} />
      </div>
    )
  }
  if (conversations.isPending) return <FullPageLoading />
  const list = conversations.data ?? []
  const target = list.find((c) => c.id === lastOpened(team.id)) ?? list.find((c) => c.isDefault) ?? list[0]
  if (!target) return <ConversationList team={team} />
  return <Navigate to={`/t/${team.id}/c/${target.id}`} replace />
}
