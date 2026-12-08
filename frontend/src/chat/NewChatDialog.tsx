import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { useCreateGroup, useOpenChat } from '../api/chats'
import { TextField } from '../ui/Field'
import { post } from '../api/client'
import { upsertConversation } from '../api/conversations'
import type { Conversation, Person } from '../api/types'
import { PickColleaguesDialog } from './PickColleaguesDialog'

/** 开私聊和小群时最多选几个人（不含自己），和服务器一样 */
const MAX_CHAT_PEOPLE = 8
/** 新建群组一次最多选几个人（不含自己），和服务器一样；建好以后还能再拉 */
const MAX_GROUP_PEOPLE = 50
/** 群名最长几个字，和服务器一样 */
const GROUP_NAME_MAX = 64

/**
 * 「新聊天」：搜全公司的同事，选 1 人是私聊，选多人是小群。同一组人已经聊过就打开原来那个。
 * 带 withPerson 时是从资料卡点「建群聊」进来的（像 WhatsApp）：那个人已经选好，至少再选 1 个人，建的一定是小群。
 * 带 onNewGroup 时说明下面有个「新建群组」链接（手机上没有单独的按钮，从这里进）
 */
export function NewChatDialog({ open, onClose, withPerson, onNewGroup }: {
  open: boolean
  onClose: () => void
  withPerson?: Person
  onNewGroup?: () => void
}) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const openChat = useOpenChat()
  const close = () => {
    openChat.reset()
    onClose()
  }
  return (
    <PickColleaguesDialog
      open={open}
      title={withPerson ? t('chat.groupWithTitle', { name: withPerson.displayName }) : t('chats.newTitle')}
      lead={withPerson ? t('chat.groupWithLead', { name: withPerson.displayName, count: MAX_CHAT_PEOPLE }) : t('chats.newLead')}
      max={MAX_CHAT_PEOPLE}
      min={withPerson ? 2 : 1}
      initial={withPerson && [withPerson]}
      submitLabel={(count) =>
        withPerson || count > 1 ? t('chat.startGroup', { count: Math.max(count, 2) + 1 }) : t('chat.startDirect')
      }
      aside={
        onNewGroup && (
          <button
            type="button"
            className="link-button"
            onClick={() => {
              close()
              onNewGroup()
            }}
          >
            {t('chats.newGroupLink')}
          </button>
        )
      }
      busy={openChat.isPending}
      error={openChat.error}
      onSubmit={(userIds) =>
        openChat.mutate(userIds, {
          onSuccess: (c) => {
            close()
            navigate(`/chat/c/${c.id}`)
          },
        })
      }
      onClose={close}
    />
  )
}

/**
 * 「新建群组」：先起群名（必填），再从全公司的同事里选人（至少 1 个）。总是建新的，
 * 同样的人也能有好几个群（比如「项目A」「项目B」），不像「新聊天」那样打开原来那个
 */
export function NewGroupDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const create = useCreateGroup()
  const [name, setName] = useState('')
  const close = () => {
    create.reset()
    setName('')
    onClose()
  }
  const cleanName = name.trim()
  return (
    <PickColleaguesDialog
      open={open}
      title={t('chats.newGroupTitle')}
      lead={t('chats.newGroupLead', { count: MAX_GROUP_PEOPLE })}
      max={MAX_GROUP_PEOPLE}
      header={
        <TextField
          label={t('chat.groupName')}
          value={name}
          autoFocus
          required
          maxLength={GROUP_NAME_MAX}
          placeholder={t('chats.newGroupNamePlaceholder')}
          onChange={(e) => setName(e.target.value)}
        />
      }
      ready={cleanName.length > 0}
      submitLabel={(count) => t('chats.newGroupSubmit', { count: count + 1 })}
      busy={create.isPending}
      error={create.error}
      onSubmit={(userIds) =>
        create.mutate(
          { name: cleanName, userIds },
          {
            onSuccess: (c) => {
              close()
              navigate(`/chat/c/${c.id}`)
            },
          },
        )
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
      submitLabel={(count) => t('chat.addPeopleSubmit', { count })}
      busy={add.isPending}
      error={add.error}
      onSubmit={(userIds) => add.mutate(userIds, { onSuccess: close })}
      onClose={close}
    />
  )
}
