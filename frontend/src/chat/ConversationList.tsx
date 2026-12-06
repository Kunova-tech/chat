import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { NavLink } from 'react-router'
import { useMe } from '../api/account'
import { useChats } from '../api/chats'
import { conversationPath, useConversations, usePresence } from '../api/conversations'
import type { Conversation, Team } from '../api/types'
import { Avatar } from '../ui/Avatar'
import { BellOffIcon, CompassIcon, HashIcon, LockIcon, PinIcon, PlusIcon } from '../ui/icons'
import { BrowseChannelsDialog, NewChannelDialog } from './dialogs'
import { conversationAvatar, conversationTitle, othersIn, usePeopleMap } from './names'
import { NewChatDialog } from './NewChatDialog'

const byRecent = (a: Conversation, b: Conversation) => (b.lastMessageAt ?? '').localeCompare(a.lastMessageAt ?? '')

/** 页面别处（比如「聊天」首页的空白提示）要打开「新聊天」时发这个事件，侧栏的聊天列表接住 */
export const NEW_CHAT_EVENT = 'chat:new-chat'

/** 负责人和公司管理员（自己也在团队里）能建频道；成员只能浏览和加入公开频道 */
const canCreateChannel = (team: Team, meRole: string | undefined) =>
  team.role === 'admin' || (team.role !== null && meRole === 'superadmin')

/** 团队侧栏里的频道列表（团队只放频道）。手机上作为团队首页单独显示 */
export function ConversationList({ team }: { team: Team }) {
  const { t } = useTranslation()
  const me = useMe().data
  const conversations = useConversations(team.id)
  const [dialog, setDialog] = useState<'channel' | 'browse' | null>(null)
  const all = conversations.data ?? []
  // 置顶的单独放最上面，下面的分组里就不再出现
  const pinned = all.filter((c) => c.pinned).sort(byRecent)
  const channels = all
    .filter((c) => !c.pinned && c.type === 'channel')
    .sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || (a.name ?? '').localeCompare(b.name ?? ''))

  return (
    <div className="convo-list">
      <PinnedSection list={pinned} />
      <section aria-labelledby="channels-heading">
        <div className="convo-section-head">
          <h2 id="channels-heading">{t('chat.channels')}</h2>
          <span className="convo-section-actions">
            <button
              type="button"
              className="icon-button icon-button-small"
              title={t('chat.browseChannels')}
              aria-label={t('chat.browseChannels')}
              onClick={() => setDialog('browse')}
            >
              <CompassIcon />
            </button>
            {canCreateChannel(team, me?.role) && (
              <button
                type="button"
                className="icon-button icon-button-small"
                title={t('chat.newChannel')}
                aria-label={t('chat.newChannel')}
                onClick={() => setDialog('channel')}
              >
                <PlusIcon />
              </button>
            )}
          </span>
        </div>
        <ul>
          {channels.map((c) => (
            <ConversationItem key={c.id} conversation={c} />
          ))}
        </ul>
      </section>

      <NewChannelDialog teamId={team.id} open={dialog === 'channel'} onClose={() => setDialog(null)} />
      <BrowseChannelsDialog teamId={team.id} open={dialog === 'browse'} onClose={() => setDialog(null)} />
    </div>
  )
}

/**
 * 「聊天」侧栏：我所有的私聊和小群，最近有消息的在上面，顶上「新聊天」按钮。手机上作为聊天首页单独显示。
 * listenForNew：接住页面别处发来的「打开新聊天」（只让侧栏那一份接，免得手机上开两个框）
 */
export function ChatList({ listenForNew = false }: { listenForNew?: boolean }) {
  const { t } = useTranslation()
  const chats = useChats()
  const [open, setOpen] = useState(false)
  // 手机上这个列表会出现两份（隐藏的侧栏和页面），id 不能写死
  const headingId = useId()
  const all = chats.data ?? []
  const pinned = all.filter((c) => c.pinned).sort(byRecent)
  const list = all.filter((c) => !c.pinned).sort(byRecent)

  useEffect(() => {
    if (!listenForNew) return
    const onNew = () => setOpen(true)
    window.addEventListener(NEW_CHAT_EVENT, onNew)
    return () => window.removeEventListener(NEW_CHAT_EVENT, onNew)
  }, [listenForNew])

  return (
    <div className="convo-list">
      <button type="button" className="btn btn-primary chat-new" onClick={() => setOpen(true)}>
        <PlusIcon width={16} height={16} />
        {t('chats.new')}
      </button>
      <PinnedSection list={pinned} />
      <section aria-labelledby={headingId}>
        <div className="convo-section-head">
          <h2 id={headingId}>{t('chats.recent')}</h2>
        </div>
        {all.length === 0 && chats.isSuccess ? (
          <button type="button" className="convo-empty" onClick={() => setOpen(true)}>
            {t('chats.empty')}
          </button>
        ) : (
          <ul>
            {list.map((c) => (
              <ConversationItem key={c.id} conversation={c} />
            ))}
          </ul>
        )}
      </section>
      <NewChatDialog open={open} onClose={() => setOpen(false)} />
    </div>
  )
}

function PinnedSection({ list }: { list: Conversation[] }) {
  const { t } = useTranslation()
  const headingId = useId()
  if (list.length === 0) return null
  return (
    <section aria-labelledby={headingId}>
      <div className="convo-section-head">
        <h2 id={headingId}>
          <PinIcon width={13} height={13} />
          {t('chat.pinned')}
        </h2>
      </div>
      <ul>
        {list.map((c) => (
          <ConversationItem key={c.id} conversation={c} />
        ))}
      </ul>
    </section>
  )
}

function ConversationItem({ conversation: c }: { conversation: Conversation }) {
  const { t } = useTranslation()
  const me = useMe().data
  const members = usePeopleMap(c.teamId)
  const presence = usePresence().data
  if (!me) return null
  const title = conversationTitle(c, members, me.id, t)
  const unread = c.unreadCount > 0
  const needsYou = c.mentionCount > 0
  const others = othersIn(c, me.id)
  const online = c.type === 'dm' && others[0] !== undefined && presence?.has(others[0])
  const muted = c.notifyLevel === 'none'

  return (
    <li>
      <NavLink
        to={conversationPath(c)}
        className={`convo-item${unread ? ' is-unread' : ''}${needsYou ? ' needs-you' : ''}${muted ? ' is-muted' : ''}`}
      >
        <span className="convo-icon">
          {c.type === 'channel' ? (
            c.isPrivate ? <LockIcon /> : <HashIcon />
          ) : (
            <span className="convo-avatar">
              <Avatar name={title} seed={others[0] ?? c.id} size={24} src={conversationAvatar(c, members, me.id)} />
              {c.type === 'dm' && <span className={`presence-dot${online ? ' is-online' : ''}`} aria-hidden="true" />}
            </span>
          )}
        </span>
        <span className="convo-name name-clip" title={title}>
          {title}
          {c.type === 'dm' && <span className="visually-hidden">{t('chat.presenceSuffix', { status: online ? t('chat.online') : t('chat.offline') })}</span>}
        </span>
        {muted && (
          <span className="convo-muted" title={t('chat.muted')}>
            <BellOffIcon width={14} height={14} />
            <span className="visually-hidden">{t('chat.muted')}</span>
          </span>
        )}
        {needsYou && (
          <span className="convo-mention" title={t('chat.needsYou')}>
            @<span className="visually-hidden">{t('chat.needsYouCount', { count: c.mentionCount })}</span>
          </span>
        )}
        {unread && (
          <span className="convo-badge">
            {c.unreadCount > 99 ? '99+' : c.unreadCount}
            <span className="visually-hidden">{t('chat.unreadSuffix')}</span>
          </span>
        )}
      </NavLink>
    </li>
  )
}
