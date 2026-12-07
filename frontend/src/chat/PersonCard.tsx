import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useParams } from 'react-router'
import { useMe } from '../api/account'
import { useChats, useOpenChat } from '../api/chats'
import { conversationPath, usePresenceOf } from '../api/conversations'
import { usePeople } from '../api/users'
import { copyText } from '../lib/clipboard'
import { Avatar } from '../ui/Avatar'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import { presenceLabel } from './presence'

/** 资料卡：头像、名字、在线状态、邮箱（能复制），能直接发消息。别人的头像、名字和群成员都点得开 */
export function PersonCard({ userId, open, onClose }: { userId: string; open: boolean; onClose: () => void }) {
  const { t } = useTranslation()
  return (
    <Dialog open={open} title={t('chat.cardTitle')} onClose={onClose}>
      {/* 里面的东西只在打开时才查，消息旁边的每个名字都挂一个也不贵 */}
      <CardBody userId={userId} onClose={onClose} />
    </Dialog>
  )
}

function CardBody({ userId, onClose }: { userId: string; onClose: () => void }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { conversationId } = useParams()
  const me = useMe().data!
  const person = usePeople([userId]).data?.find((p) => p.id === userId)
  const status = usePresenceOf(userId)
  const chats = useChats().data
  const openChat = useOpenChat()
  const [copied, setCopied] = useState(false)

  // 已经在和他的私聊里，就不用再「发消息」了
  const current = chats?.find((c) => c.id === conversationId)
  const inDirectWith = current?.type === 'dm' && current.memberIds.includes(userId)
  const inactive = person?.active === false
  const canMessage = userId !== me.id && !inDirectWith && !inactive && person !== undefined

  const copy = async () => {
    if (person && (await copyText(person.email))) setCopied(true)
  }
  const message = () =>
    openChat.mutate([userId], {
      onSuccess: (c) => {
        onClose()
        navigate(conversationPath(c))
      },
    })

  if (!person) return <p className="dialog-text">{t('common.loading')}</p>
  return (
    <>
      <div className="person-card">
        <Avatar name={person.displayName} seed={person.id} size={72} src={person.avatarUrl} />
        <p className="person-card-name name-wrap">{person.displayName}</p>
        <p className="person-card-status">
          {inactive ? t('chat.cardDeactivated') : presenceLabel(status, t)}
        </p>
        <div className="person-card-email">
          <span className="name-wrap">{person.email}</span>
          <Button type="button" variant="quiet" size="small" onClick={() => void copy()}>
            {copied ? t('chat.cardCopied') : t('chat.cardCopy')}
          </Button>
        </div>
      </div>
      <ErrorNotice error={openChat.error} />
      <div className="dialog-actions">
        <Button type="button" variant="quiet" onClick={onClose}>
          {t('common.close')}
        </Button>
        {canMessage && (
          <Button type="button" busy={openChat.isPending} onClick={message}>
            {t('chat.cardMessage')}
          </Button>
        )}
      </div>
    </>
  )
}
