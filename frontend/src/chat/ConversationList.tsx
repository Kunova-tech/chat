import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { NavLink } from 'react-router'
import { useMe } from '../api/account'
import { useConversations, usePresence } from '../api/conversations'
import type { Conversation, Team } from '../api/types'
import { Avatar } from '../ui/Avatar'
import { BellOffIcon, CompassIcon, HashIcon, LockIcon, PinIcon, PlusIcon } from '../ui/icons'
import { BrowseChannelsDialog, NewChannelDialog, PeopleDialog } from './dialogs'
import { conversationAvatar, conversationTitle, othersIn, useMemberMap } from './names'

/** 侧栏里的频道和私聊列表。手机上作为聊天首页单独显示 */
export function ConversationList({ team }: { team: Team }) {
  const { t } = useTranslation()
  const conversations = useConversations(team.id)
  const [dialog, setDialog] = useState<'channel' | 'browse' | 'direct' | null>(null)
  const canCreateChannel = team.role !== 'guest'
  const all = conversations.data ?? []
  const byRecent = (a: Conversation, b: Conversation) => (b.lastMessageAt ?? '').localeCompare(a.lastMessageAt ?? '')
  // 置顶的单独放最上面，下面的分组里就不再出现
  const pinned = all.filter((c) => c.pinned).sort(byRecent)
  const list = all.filter((c) => !c.pinned)
  const channels = list
    .filter((c) => c.type === 'channel')
    .sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || (a.name ?? '').localeCompare(b.name ?? ''))
  const directs = list
    .filter((c) => c.type !== 'channel')
    .sort(byRecent)

  return (
    <div className="convo-list">
      {pinned.length > 0 && (
        <section aria-labelledby="pinned-heading">
          <div className="convo-section-head">
            <h2 id="pinned-heading">
              <PinIcon width={13} height={13} />
              {t('chat.pinned')}
            </h2>
          </div>
          <ul>
            {pinned.map((c) => (
              <ConversationItem key={c.id} team={team} conversation={c} />
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="channels-heading">
        <div className="convo-section-head">
          <h2 id="channels-heading">{t('chat.channels')}</h2>
          {canCreateChannel && (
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
              <button
                type="button"
                className="icon-button icon-button-small"
                title={t('chat.newChannel')}
                aria-label={t('chat.newChannel')}
                onClick={() => setDialog('channel')}
              >
                <PlusIcon />
              </button>
            </span>
          )}
        </div>
        <ul>
          {channels.map((c) => (
            <ConversationItem key={c.id} team={team} conversation={c} />
          ))}
        </ul>
      </section>

      <section aria-labelledby="dm-heading">
        <div className="convo-section-head">
          <h2 id="dm-heading">{t('chat.directMessages')}</h2>
          <button
            type="button"
            className="icon-button icon-button-small"
            title={t('chat.newDirect')}
            aria-label={t('chat.newDirect')}
            onClick={() => setDialog('direct')}
          >
            <PlusIcon />
          </button>
        </div>
        {directs.length === 0 && conversations.isSuccess && !pinned.some((c) => c.type !== 'channel') ? (
          <button type="button" className="convo-empty" onClick={() => setDialog('direct')}>
            {t('chat.noDirects')}
          </button>
        ) : (
          <ul>
            {directs.map((c) => (
              <ConversationItem key={c.id} team={team} conversation={c} />
            ))}
          </ul>
        )}
      </section>

      <NewChannelDialog team={team} open={dialog === 'channel'} onClose={() => setDialog(null)} />
      <BrowseChannelsDialog team={team} open={dialog === 'browse'} onClose={() => setDialog(null)} />
      <PeopleDialog team={team} mode={{ kind: 'direct' }} open={dialog === 'direct'} onClose={() => setDialog(null)} />
    </div>
  )
}

function ConversationItem({ team, conversation: c }: { team: Team; conversation: Conversation }) {
  const { t } = useTranslation()
  const me = useMe().data
  const members = useMemberMap(team.id)
  const presence = usePresence(team.id).data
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
        to={`/t/${team.id}/c/${c.id}`}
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
