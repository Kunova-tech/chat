import { Navigate } from 'react-router'
import { useConversations } from '../api/conversations'
import { FullPageLoading } from '../app/FullPageLoading'
import { useMobileShell } from '../app/mobile/useMobileShell'
import { useCurrentTeam } from '../teams/useCurrentTeam'
import { ConversationList } from './ConversationList'
import { lastOpened, waitForLastOpened } from './lastOpened'
import { MOBILE, useMediaQuery } from './useMediaQuery'

/**
 * 团队首页：电脑上直接打开上次看的频道（没有就打开默认频道）；
 * 手机外框里去「团队」页并展开这个团队；桌面版窗口拉窄时（没有手机外框）显示频道列表
 */
export function ChatHome() {
  const team = useCurrentTeam()!
  const narrow = useMediaQuery(MOBILE)
  const mobile = useMobileShell()
  const conversations = useConversations(team.id)

  if (mobile) return <Navigate to={`/teams?open=${team.id}`} replace />
  if (narrow) {
    return (
      <div className="chat-home-mobile">
        <ConversationList team={team} />
      </div>
    )
  }
  if (conversations.isPending) return <FullPageLoading />
  const list = conversations.data ?? []
  if (waitForLastOpened(team.id, list, conversations.isFetching)) return <FullPageLoading />
  const target = list.find((c) => c.id === lastOpened(team.id)) ?? list.find((c) => c.isDefault) ?? list[0]
  if (!target) return <ConversationList team={team} />
  return <Navigate to={`/t/${team.id}/c/${target.id}`} replace />
}
