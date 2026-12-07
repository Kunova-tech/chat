import { useMutation, useQueries } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useMe } from '../api/account'
import { useChats } from '../api/chats'
import { api } from '../api/client'
import { conversationsKey, forwardMessage } from '../api/conversations'
import { useTeams } from '../api/teams'
import type { Conversation, Message } from '../api/types'
import { Avatar } from '../ui/Avatar'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import { TextField } from '../ui/Field'
import { CheckIcon, HashIcon, LockIcon } from '../ui/icons'
import { byChannelOrder, byRecent, canCreateChannel } from './listRules'
import { conversationAvatar, conversationTitle, othersIn, partnerInactive, usePeopleMap } from './names'

/** 一次最多转发到几个会话，和服务器一样 */
const MAX_TARGETS = 10

interface Target {
  conversation: Conversation
  title: string
  /** 频道所在的团队名 */
  place: string | null
}

/**
 * 转发一条消息：从我所在的聊天和频道里选（可搜索，最多 10 个）。公告模式下我不是负责人的频道、
 * 对方已停用的私聊不列出来（服务器照样会检查）。关掉时 onClose 带上转发了几个会话，取消是 0。
 * 只在要转发时才挂上：每条消息都带一份弹窗和一堆请求太重。
 */
export function ForwardDialog({ message, onClose }: { message: Message; onClose: (forwarded: number) => void }) {
  const { t } = useTranslation()
  const me = useMe().data!
  const chats = useChats()
  const teams = useTeams()
  const chatPeople = usePeopleMap(null)
  const channelLists = useQueries({
    queries: (teams.data ?? []).map((team) => ({
      queryKey: conversationsKey(team.id),
      queryFn: () => api<Conversation[]>(`/api/teams/${team.id}/conversations`),
    })),
  })
  const [query, setQuery] = useState('')
  const [picked, setPicked] = useState<string[]>([])
  const send = useMutation({
    mutationFn: (ids: string[]) => forwardMessage(message.id, ids),
    onSuccess: (_, ids) => onClose(ids.length),
  })

  const targets: Target[] = [
    ...[...(chats.data ?? [])]
      .sort(byRecent)
      .filter((c) => !partnerInactive(c, chatPeople, me.id))
      .map((c) => ({ conversation: c, title: conversationTitle(c, chatPeople, me.id, t), place: null })),
    ...(teams.data ?? []).flatMap((team, i) =>
      [...(channelLists[i]?.data ?? [])]
        .sort(byChannelOrder)
        // 公告模式：只有负责人能发
        .filter((c) => c.postPolicy !== 'leaders' || canCreateChannel(team, me.role))
        .map((c) => ({ conversation: c, title: c.name ?? '', place: team.name })),
    ),
  ]
  const needle = query.trim().toLowerCase()
  const shown = needle ? targets.filter((x) => `${x.title} ${x.place ?? ''}`.toLowerCase().includes(needle)) : targets
  const loading = chats.isPending || teams.isPending || channelLists.some((q) => q.isPending)

  const toggle = (id: string) =>
    setPicked((list) => (list.includes(id) ? list.filter((x) => x !== id) : list.length >= MAX_TARGETS ? list : [...list, id]))

  return (
    <Dialog
      open
      title={t('chat.forwardTitle')}
      onClose={() => onClose(0)}
      actions={
        <>
          <Button variant="quiet" onClick={() => onClose(0)}>
            {t('common.cancel')}
          </Button>
          <Button disabled={picked.length === 0} busy={send.isPending} onClick={() => send.mutate(picked)}>
            {t('chat.forwardSubmit', { count: picked.length })}
          </Button>
        </>
      }
    >
      <p className="dialog-text">{t('chat.forwardLead', { max: MAX_TARGETS })}</p>
      <TextField
        label={t('chat.forwardSearch')}
        type="search"
        value={query}
        autoFocus
        maxLength={100}
        onChange={(e) => setQuery(e.target.value)}
      />
      {picked.length >= MAX_TARGETS && (
        <p className="dialog-text" role="status">
          {t('chat.forwardMax', { max: MAX_TARGETS })}
        </p>
      )}
      {!loading && shown.length === 0 && <p className="dialog-text">{t('chat.forwardNone')}</p>}
      <ul className="pick-list" aria-label={t('chat.forwardTitle')}>
        {shown.map(({ conversation: c, title, place }) => {
          const selected = picked.includes(c.id)
          return (
            <li key={c.id}>
              <button
                type="button"
                className={`pick-row pick-person${selected ? ' is-picked' : ''}`}
                aria-pressed={selected}
                onClick={() => toggle(c.id)}
              >
                {c.type === 'channel' ? (
                  <span className="pick-icon" aria-hidden="true">
                    {c.isPrivate ? <LockIcon width={16} height={16} /> : <HashIcon width={16} height={16} />}
                  </span>
                ) : (
                  <Avatar
                    name={title}
                    seed={othersIn(c, me.id)[0] ?? c.id}
                    size={32}
                    src={conversationAvatar(c, chatPeople, me.id)}
                  />
                )}
                <span className="pick-text">
                  <span className="pick-name name-clip" title={title}>
                    {title}
                  </span>
                  {place && (
                    <span className="pick-meta name-clip" title={place}>
                      {place}
                    </span>
                  )}
                </span>
                <span className="pick-check" aria-hidden="true">
                  {selected && <CheckIcon width={14} height={14} />}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
      <ErrorNotice error={send.error} />
    </Dialog>
  )
}
