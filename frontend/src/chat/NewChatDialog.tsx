import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { useMe } from '../api/account'
import { useCreateGroup, useOpenChat } from '../api/chats'
import { GroupAvatar } from '../ui/GroupAvatar'
import { post } from '../api/client'
import { upsertConversation } from '../api/conversations'
import type { Conversation, Person } from '../api/types'
import { PickColleaguesDialog } from './PickColleaguesDialog'

/** 一次最多选几个人（不含自己），和服务器建群的上限一样；建好以后还能再拉 */
const MAX_GROUP_PEOPLE = 50
/** 群名最长几个字，和服务器一样 */
const GROUP_NAME_MAX = 64

/** 选到几个人（不含自己）起算建群：2 个，加上自己 3 人 */
const isGroup = (count: number) => count >= 2

/**
 * 「新聊天」：一个按钮管私聊和建群。搜全公司的同事，选 1 个人是私聊（聊过就打开原来那个）；
 * 选 2 个或更多人（加上自己 3 人起）就变成「新建群组」：出现群头像和群名（不填就用前几个人的名字，像微信），
 * 总是建新群，同样的人也能有好几个群（比如「项目A」「项目B」）。
 * 带 withPerson 时是从资料卡点「建群聊」进来的（像 WhatsApp）：那个人已经选好，至少再选 1 个人，建的一定是群
 */
export function NewChatDialog({ open, onClose, withPerson }: { open: boolean; onClose: () => void; withPerson?: Person }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const me = useMe().data
  const openChat = useOpenChat()
  const create = useCreateGroup()
  const [name, setName] = useState('')
  const nameId = useId()
  const close = () => {
    openChat.reset()
    create.reset()
    setName('')
    onClose()
  }
  const done = (c: Conversation) => {
    close()
    navigate(`/chat/c/${c.id}`)
  }
  const cleanName = name.trim()
  // 没起群名时用的名字：自己和选的人，前三个名字，多了加省略号
  const fallbackName = (picked: Person[]) => {
    const names = [me?.displayName, ...picked.map((p) => p.displayName)].filter(Boolean) as string[]
    const joined = names.slice(0, 3).join(t('chats.groupNameJoin')) + (names.length > 3 ? '…' : '')
    return joined.length > GROUP_NAME_MAX ? `${joined.slice(0, GROUP_NAME_MAX - 1)}…` : joined
  }
  return (
    <PickColleaguesDialog
      open={open}
      title={(picked) =>
        withPerson
          ? t('chat.groupWithTitle', { name: withPerson.displayName })
          : isGroup(picked.length)
            ? t('chats.newGroupTitle')
            : t('chats.newTitle')
      }
      lead={(picked) =>
        isGroup(picked.length) ? undefined : withPerson ? t('chat.groupWithLead', { name: withPerson.displayName }) : t('chats.newLead')
      }
      max={MAX_GROUP_PEOPLE}
      min={withPerson ? 2 : 1}
      selectAll
      initial={withPerson && [withPerson]}
      footer={(picked) =>
        isGroup(picked.length) && (
          <div className="new-group-head">
            <GroupAvatar
              people={picked.map((p) => ({ id: p.id, name: p.displayName, src: p.avatarUrl }))}
              name={cleanName || t('chats.newGroupTitle')}
              seed={nameId}
              size={44}
            />
            <label className="visually-hidden" htmlFor={nameId}>
              {t('chat.groupName')}
            </label>
            <input
              id={nameId}
              className="input new-group-name"
              value={name}
              maxLength={GROUP_NAME_MAX}
              placeholder={t('chats.newGroupNameDefault', { name: fallbackName(picked) })}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
        )
      }
      summary={(count) => (isGroup(count) ? t('chats.newGroupSummary', { count, total: count + 1 }) : '')}
      submitLabel={(count) => (isGroup(count) || withPerson ? t('chats.newGroupSubmit') : t('chat.startDirect'))}
      busy={openChat.isPending || create.isPending}
      error={openChat.error ?? create.error}
      onSubmit={(userIds, picked) =>
        isGroup(userIds.length)
          ? create.mutate({ name: cleanName || fallbackName(picked), userIds }, { onSuccess: done })
          : openChat.mutate(userIds, { onSuccess: done })
      }
      onClose={close}
    />
  )
}

/** 往小群里加人：也是从全公司的同事里选 */
export function AddToGroupDialog({ conversation, open, onClose }: { conversation: Conversation; open: boolean; onClose: () => void }) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const add = useMutation({
    mutationFn: (userIds: string[]) => post<Conversation>(`/api/conversations/${conversation.id}/members`, { userIds }),
    onSuccess: (c) => upsertConversation(client, c),
  })
  const close = () => {
    add.reset()
    onClose()
  }
  return (
    <PickColleaguesDialog
      open={open}
      title={t('chat.addPeopleTitle')}
      lead={t('chat.addPeopleLead')}
      max={50}
      exclude={new Set(conversation.memberIds)}
      selectAll
      submitLabel={(count) => t('chat.addPeopleSubmit', { count })}
      busy={add.isPending}
      error={add.error}
      onSubmit={(userIds) => add.mutate(userIds, { onSuccess: close })}
      onClose={close}
    />
  )
}
