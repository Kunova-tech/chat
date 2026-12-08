import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useParams } from 'react-router'
import { useMe } from '../api/account'
import { useChats, useOpenChat } from '../api/chats'
import { conversationPath, useLastSeen, usePresenceOf } from '../api/conversations'
import type { Conversation, Person } from '../api/types'
import { usePeople } from '../api/users'
import { useStartCall } from '../calls/useStartCall'
import { copyText } from '../lib/clipboard'
import { roleLine, telHref } from '../profile/details'
import { errorMessage } from '../lib/errors'
import { Avatar } from '../ui/Avatar'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import { CopyIcon } from '../ui/icons'
import { NewChatDialog } from './NewChatDialog'
import { lastSeenLabel, presenceDotClass, presenceLabel } from './presence'

/**
 * 资料卡：一页放全，不滚动。头像（带在线状态点）、名字、状态、「职位 · 部门」，下面邮箱、电话（都能复制，电话在手机上点了直接拨号），
 * 再下面「建群聊」「语音通话」「发消息」。别人的头像、名字和群成员都点得开
 */
export function PersonCard({ userId, open, onClose }: { userId: string; open: boolean; onClose: () => void }) {
  const { t } = useTranslation()
  // 「建群聊」：关掉资料卡，打开选人弹窗，这个人已经选好（像 WhatsApp 在联系人资料里建群）。
  // 记下整个人：有的地方关卡时把 userId 清空
  const [groupWith, setGroupWith] = useState<Person | null>(null)
  return (
    <>
      <Dialog open={open} title={t('chat.cardTitle')} onClose={onClose}>
        {/* 里面的东西只在打开时才查，消息旁边的每个名字都挂一个也不贵 */}
        <CardBody
          userId={userId}
          onClose={onClose}
          onNewGroup={(person) => {
            onClose()
            setGroupWith(person)
          }}
        />
      </Dialog>
      {groupWith && <NewChatDialog open withPerson={groupWith} onClose={() => setGroupWith(null)} />}
    </>
  )
}

/** 现在的时间，running 时每分钟更新一次 */
function useMinuteClock(running: boolean) {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    if (!running) return
    const timer = setInterval(() => setNow(new Date()), 60_000)
    return () => clearInterval(timer)
  }, [running])
  return now
}

function CardBody({ userId, onClose, onNewGroup }: { userId: string; onClose: () => void; onNewGroup: (person: Person) => void }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { conversationId } = useParams()
  const me = useMe().data!
  const person = usePeople([userId]).data?.find((p) => p.id === userId)
  const status = usePresenceOf(userId)
  // 离线时显示「最后在线 5 分钟前」（像 Teams、Telegram）；卡开着时每分钟刷新一下「几分钟前」
  const showLastSeen = status === 'offline' && person?.active !== false && userId !== me.id
  const lastSeen = useLastSeen(userId, showLastSeen).data
  const now = useMinuteClock(showLastSeen && !!lastSeen)
  const chats = useChats().data
  const openChat = useOpenChat()
  const call = useStartCall()
  const [copied, setCopied] = useState<'email' | 'phone' | null>(null)

  // 已经在和他的私聊里，就不用再「发消息」了
  const current = chats?.find((c) => c.id === conversationId)
  const inDirectWith = current?.type === 'dm' && current.memberIds.includes(userId)
  const inactive = person?.active === false
  const usable = userId !== me.id && !inactive && person !== undefined
  const canMessage = usable && !inDirectWith

  const copy = async (what: 'email' | 'phone', text: string) => {
    if (await copyText(text)) setCopied(what)
  }
  const goTo = (c: Conversation) => {
    onClose()
    navigate(conversationPath(c))
  }
  const message = () => openChat.mutate([userId], { onSuccess: goTo })
  // 语音通话：先打开（或找到）和他的私聊，再在那里发起；发不起来（地址不安全、通话没开通）就留在卡上说原因
  const voiceCall = async () => {
    const chat = inDirectWith && current ? current : await openChat.mutateAsync([userId]).catch(() => null)
    if (!chat) return
    if (await call.begin(chat.id, 'voice')) goTo(chat)
  }

  if (!person) return <p className="dialog-text">{t('common.loading')}</p>
  const role = roleLine(person.jobTitle, person.department)
  const phone = inactive ? null : person.phone
  return (
    <>
      <div className="person-card">
        <div className="person-card-avatar">
          <Avatar name={person.displayName} seed={person.id} size={72} src={person.avatarUrl} />
          {!inactive && <span className={presenceDotClass(status)} aria-hidden="true" />}
        </div>
        <p className="person-card-name name-wrap">{person.displayName}</p>
        <p className="person-card-status">
          {inactive
            ? t('chat.cardDeactivated')
            : status === 'offline' && lastSeen
              ? lastSeenLabel(lastSeen, t, now)
              : presenceLabel(status, t)}
        </p>
        {role && <p className="person-card-role name-wrap">{role}</p>}
        <dl className="person-card-facts">
          <div className="person-card-fact">
            <dt>{t('chat.cardEmail')}</dt>
            <dd>
              <a className="name-wrap" href={`mailto:${person.email}`}>
                {person.email}
              </a>
              <CopyButton done={copied === 'email'} label={t('chat.cardCopyEmail')} onClick={() => void copy('email', person.email)} />
            </dd>
          </div>
          {phone && (
            <div className="person-card-fact">
              <dt>{t('chat.cardPhone')}</dt>
              <dd>
                <a href={telHref(phone)}>{phone}</a>
                <CopyButton done={copied === 'phone'} label={t('chat.cardCopyPhone')} onClick={() => void copy('phone', phone)} />
              </dd>
            </div>
          )}
        </dl>
      </div>
      <ErrorNotice error={openChat.error} />
      {(call.notice || call.error) && (
        <div className="notice notice-error" role="alert">
          {call.notice ?? errorMessage(call.error, t)}
        </div>
      )}
      <div className="dialog-actions person-card-actions">
        <Button type="button" variant="quiet" onClick={onClose}>
          {t('common.close')}
        </Button>
        {usable && (
          <Button type="button" variant="quiet" onClick={() => onNewGroup(person)}>
            {t('chat.cardNewGroup')}
          </Button>
        )}
        {usable && (
          <Button type="button" variant="quiet" busy={call.busy} onClick={() => void voiceCall()}>
            {t('calls.voiceCall')}
          </Button>
        )}
        {canMessage && (
          <Button type="button" busy={openChat.isPending && !call.busy} onClick={message}>
            {t('chat.cardMessage')}
          </Button>
        )}
      </div>
    </>
  )
}

/** 复制按钮：只有图标，读屏念「复制邮箱」；复制好了换成「已复制」几个字 */
function CopyButton({ done, label, onClick }: { done: boolean; label: string; onClick: () => void }) {
  const { t } = useTranslation()
  return (
    <button type="button" className="person-card-copy" aria-label={done ? t('chat.cardCopied') : label} title={label} onClick={onClick}>
      {done ? <span className="person-card-copied">{t('chat.cardCopied')}</span> : <CopyIcon width={15} height={15} />}
    </button>
  )
}
