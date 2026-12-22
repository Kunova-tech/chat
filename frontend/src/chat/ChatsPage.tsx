import { useTranslation } from 'react-i18next'
import { Navigate } from 'react-router'
import { useChats } from '../api/chats'
import { FullPageLoading } from '../app/FullPageLoading'
import { ErrorNotice } from '../ui/ErrorNotice'
import { Button } from '../ui/Button'
import { ChatIcon } from '../ui/icons'
import { ChatList, NEW_CHAT_EVENT } from './ConversationList'
import { lastOpened, waitForLastOpened } from './lastOpened'
import { MOBILE, useMediaQuery } from './useMediaQuery'
import { useMobileShell } from '../app/mobile/useMobileShell'

/**
 * 「聊天」首页（/chat）。电脑上：左边侧栏是聊天列表，这里直接打开上次看的聊天
 * （没有就打开最近的）；
 * 一个聊天都没有时提示开一个新聊天。窄屏时侧栏隐藏，这里显示聊天列表：
 * 手机外框里带筛选和浮动的「新聊天」；桌面版窗口拉窄时（没有手机外框）还是原来的列表
 */
export function ChatsPage() {
  const { t } = useTranslation()
  const narrow = useMediaQuery(MOBILE)
  const mobile = useMobileShell()
  const chats = useChats()

  if (narrow) {
    return (
      <div className="chat-home-mobile">
        <ChatList mobile={mobile} listenForNew={mobile} />
      </div>
    )
  }
  if (chats.isPending) return <FullPageLoading />
  if (chats.isError) {
    return (
      <div className="page page-narrow page-centered">
        <ErrorNotice error={chats.error} />
        <Button variant="quiet" onClick={() => void chats.refetch()}>
          {t('common.retry')}
        </Button>
      </div>
    )
  }
  // 删除了的聊天服务器不返回，也就不会自动打开它
  const list = chats.data ?? []
  if (waitForLastOpened(null, list, chats.isFetching)) return <FullPageLoading />
  const recent = [...list].sort((a, b) => (b.lastMessageAt ?? '').localeCompare(a.lastMessageAt ?? ''))
  const target = list.find((c) => c.id === lastOpened(null)) ?? recent[0]
  if (target) return <Navigate to={`/chat/c/${target.id}`} replace />
  return (
    // 和「动态」没点开一条时一样：图标、一句话、按钮，放在卡片正中间
    <div className="pane-empty chats-empty">
      <span className="pane-empty-icon" aria-hidden="true">
        <ChatIcon width={26} height={26} />
      </span>
      <h2 className="pane-empty-title">{t('chats.startTitle')}</h2>
      <p className="page-lead">{t('chats.startLead')}</p>
      <Button onClick={() => window.dispatchEvent(new CustomEvent(NEW_CHAT_EVENT))}>{t('chats.new')}</Button>
    </div>
  )
}
