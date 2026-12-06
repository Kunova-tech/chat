import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { useOpenChat } from '../api/chats'
import { post } from '../api/client'
import { upsertConversation } from '../api/conversations'
import type { Conversation } from '../api/types'
import { PickColleaguesDialog } from './PickColleaguesDialog'

/** 开私聊和小群时最多选几个人（不含自己），和服务器一样 */
const MAX_CHAT_PEOPLE = 8

/** 「新聊天」：搜全公司的同事，选 1 人是私聊，选多人是小群。同一组人已经聊过就打开原来那个 */
export function NewChatDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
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
      title={t('chats.newTitle')}
      lead={t('chats.newLead')}
      max={MAX_CHAT_PEOPLE}
      submitLabel={(count) => (count > 1 ? t('chat.startGroup', { count: count + 1 }) : t('chat.startDirect'))}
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
