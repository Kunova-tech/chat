import { useEffect, useState, type CSSProperties } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useParams } from 'react-router'
import { useMe } from '../api/account'
import { useAvailability, type Availability } from '../api/calendar'
import { useChats, useOpenChat } from '../api/chats'
import { conversationPath, useLastSeen, usePresenceOf } from '../api/conversations'
import type { Conversation, Person } from '../api/types'
import { usePeople } from '../api/users'
import { useStartCall } from '../calls/useStartCall'
import { copyText } from '../lib/clipboard'
import { departmentLabel, telHref } from '../profile/details'
import { errorMessage } from '../lib/errors'
import { Avatar } from '../ui/Avatar'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import { ChatIcon, ClockIcon, CloseIcon, CopyIcon, MailIcon, MapPinIcon, PhoneIcon, UsersIcon, VideoIcon } from '../ui/icons'
import { freeBusyLabel, localTimeLabel, timeIn, workHoursLabel, workingLocationLabel } from './availability'
import { NewChatDialog } from './NewChatDialog'
import { lastSeenLabel, presenceDotClass, presenceLabel } from './presence'

/**
 * 资料卡（2026-12 改版草图）：顶上一条紫色渐变，头像压在上面，右边状态小标签；名字和部门小标签，「部门 · 当地时间」；
 * 中间一块今天的空闲忙碌（工作时间里一小时一格，现在是绿色，开会是紫色）；然后「发消息」和语音、视频、建群聊三个小按钮；
 * 最下面邮箱、电话（都能复制，电话在手机上点了直接拨号）。别人的头像、名字和群成员都点得开
 */
export function PersonCard({ userId, open, onClose }: { userId: string; open: boolean; onClose: () => void }) {
  const { t } = useTranslation()
  // 「建群聊」：关掉资料卡，打开选人弹窗，这个人已经选好（像 WhatsApp 在联系人资料里建群）。
  // 记下整个人：有的地方关卡时把 userId 清空
  const [groupWith, setGroupWith] = useState<Person | null>(null)
  return (
    <>
      <Dialog
        open={open}
        title={t('chat.cardTitle')}
        onClose={onClose}
        className="person-dialog"
        toolbar={
          <button type="button" className="icon-button person-card-close" aria-label={t('common.close')} onClick={onClose}>
            <CloseIcon />
          </button>
        }
      >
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

/**
 * 资料卡的内容直接放在页面里（电脑上团队「成员」页右边）：和弹出来的资料卡一模一样，「建群聊」照样打开选人弹窗
 */
export function PersonDetails({ userId }: { userId: string }) {
  const [groupWith, setGroupWith] = useState<Person | null>(null)
  return (
    <div className="person-details">
      <CardBody userId={userId} onClose={() => {}} onNewGroup={setGroupWith} />
      {groupWith && <NewChatDialog open withPerson={groupWith} onClose={() => setGroupWith(null)} />}
    </div>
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
  const { t, i18n } = useTranslation()
  const navigate = useNavigate()
  const { conversationId } = useParams()
  const me = useMe().data!
  const person = usePeople([userId]).data?.find((p) => p.id === userId)
  const status = usePresenceOf(userId)
  // 离线时显示「最后在线 5 分钟前」（像 Teams、Telegram）；卡开着时每分钟刷新一下「几分钟前」
  const showLastSeen = status === 'offline' && person?.active !== false && userId !== me.id
  const lastSeen = useLastSeen(userId, showLastSeen).data
  // 空闲忙碌、工作时间、当地时间（像 Teams 资料卡上那一块）
  const availability = useAvailability(userId, person !== undefined && person.active !== false).data
  const now = useMinuteClock((showLastSeen && !!lastSeen) || !!availability)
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
  // 语音、视频通话：先打开（或找到）和他的私聊，再在那里发起；发不起来（地址不安全、通话没开通）就留在卡上说原因
  const startCall = async (kind: 'voice' | 'video') => {
    const chat = inDirectWith && current ? current : await openChat.mutateAsync([userId]).catch(() => null)
    if (!chat) return
    if (await call.begin(chat.id, kind)) goTo(chat)
  }

  if (!person) return <p className="dialog-text">{t('common.loading')}</p>
  const role = departmentLabel(person.department, i18n.language)
  const phone = inactive ? null : person.phone
  // 名字下面「当地时间 10:35」：他设了时区才写
  const localNow = availability?.timeZone ? t('chat.cardLocalTime', { time: timeIn(now, i18n.language, availability.timeZone) }) : ''
  return (
    <>
      <div className="person-card">
        {/* 上面那条：他换过封面就是他的封面照片，没换过是紫色渐变 */}
        <div
          className={person.coverUrl ? 'person-card-banner has-photo' : 'person-card-banner'}
          style={person.coverUrl ? ({ '--cover-photo': `url("${person.coverUrl}")` } as CSSProperties) : undefined}
          aria-hidden="true"
        />
        <div className="person-card-top">
          <div className="person-card-avatar">
            <Avatar name={person.displayName} seed={person.id} size={72} src={person.avatarUrl} />
            {!inactive && <span className={presenceDotClass(status)} aria-hidden="true" />}
          </div>
          <p className={`person-card-status is-${inactive ? 'inactive' : status}`}>
            {inactive
              ? t('chat.cardDeactivated')
              : status === 'offline' && lastSeen
                ? lastSeenLabel(lastSeen, t, now)
                : presenceLabel(status, t)}
          </p>
        </div>
        <p className="person-card-name name-wrap">
          {person.displayName}
          {role && <span className="member-dept-tag person-card-role">{role}</span>}
        </p>
        {localNow && <p className="person-card-localnow">{localNow}</p>}
        {!inactive && availability && <AvailabilityBox availability={availability} now={now} />}
        {usable && (
          <div className="person-card-actions">
            {canMessage && (
              <Button type="button" className="person-card-message" busy={openChat.isPending && !call.busy} onClick={message}>
                <ChatIcon />
                {t('chat.cardMessage')}
              </Button>
            )}
            <button type="button" className="person-card-action" aria-label={t('calls.voiceCall')} title={t('calls.voiceCall')} disabled={call.busy} onClick={() => void startCall('voice')}>
              <PhoneIcon />
            </button>
            <button type="button" className="person-card-action" aria-label={t('calls.videoCall')} title={t('calls.videoCall')} disabled={call.busy} onClick={() => void startCall('video')}>
              <VideoIcon />
            </button>
            <button type="button" className="person-card-action" aria-label={t('chat.cardNewGroup')} title={t('chat.cardNewGroup')} onClick={() => onNewGroup(person)}>
              <UsersIcon />
            </button>
          </div>
        )}
        <dl className="person-card-facts">
          <div className="person-card-fact">
            <dt>
              <MailIcon width={15} height={15} aria-hidden="true" />
              {t('chat.cardEmail')}
            </dt>
            <dd>
              <a className="name-wrap" href={`mailto:${person.email}`}>
                {person.email}
              </a>
              <CopyButton done={copied === 'email'} label={t('chat.cardCopyEmail')} onClick={() => void copy('email', person.email)} />
            </dd>
          </div>
          {phone && (
            <div className="person-card-fact">
              <dt>
                <PhoneIcon width={15} height={15} aria-hidden="true" />
                {t('chat.cardPhone')}
              </dt>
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
    </>
  )
}

/**
 * 资料卡中间那一块：「空闲到 15:00」/「忙碌 · 16:00 结束」/「今天都空闲」，下面一行工作时间；
 * 他的时区和我不一样时再加一行「当地时间 00:44 · 比你快 16 小时」。只有时间，不显示是什么会
 */
function AvailabilityBox({ availability, now }: { availability: Availability; now: Date }) {
  const { t, i18n } = useTranslation()
  const hours = workHoursLabel(availability, i18n.language, t)
  const local = localTimeLabel(availability.timeZone, i18n.language, t, now)
  const place = workingLocationLabel(availability, t)
  const away = Boolean(availability.outOfOfficeUntil)
  const next = availability.nextBusyAt ? new Date(availability.nextBusyAt) : null
  const nextToday = next && next.toDateString() === now.toDateString() && !availability.busyUntil
  return (
    <div className="person-card-availability">
      <div className="person-card-availability-row">
        <ClockIcon width={16} height={16} aria-hidden="true" />
        <div className="person-card-availability-main">
          <p className={`person-card-freebusy${away ? ' is-away' : availability.busyUntil || availability.focusUntil ? ' is-busy' : ''}`}>
            {freeBusyLabel(availability, i18n.language, t, now)}
          </p>
          {hours && <p className="person-card-workhours">{hours}</p>}
        </div>
        {nextToday && <span className="person-card-next">{t('chat.cardNextMeeting', { time: timeIn(next, i18n.language) })}</span>}
      </div>
      {!away && <DayBar availability={availability} now={now} />}
      {place && !away && (
        <div className="person-card-availability-row">
          <MapPinIcon width={16} height={16} aria-hidden="true" />
          <p>{place}</p>
        </div>
      )}
      {local && (
        <div className="person-card-availability-row person-card-localtime">
          <ClockIcon width={16} height={16} aria-hidden="true" />
          <p>{local}</p>
        </div>
      )}
    </div>
  )
}

/**
 * 今天工作时间的小条：一小时一格，现在这一格是绿色（空闲）或紫色（在开会），在开会到几点、下一个会那一格也是紫色。
 * 服务器只给「现在忙到几点」「下一个会几点开始」，所以只画这两段，不是一整天的日程。他和我不在一个时区时不画
 */
function DayBar({ availability, now }: { availability: Availability; now: Date }) {
  const { t } = useTranslation()
  const start = Number(availability.workStart.slice(0, 2))
  const end = Math.max(start + 1, Math.ceil(Number(availability.workEnd.slice(0, 2)) + Number(availability.workEnd.slice(3, 5)) / 60))
  const sameZone = !availability.timeZone || localTimeLabel(availability.timeZone, 'zh', t, now) === null
  if (!sameZone || end - start > 16) return null
  const hourOf = (iso: string | null) => {
    if (!iso) return null
    const d = new Date(iso)
    return d.toDateString() === now.toDateString() ? d.getHours() + d.getMinutes() / 60 : 24
  }
  const busyEnd = hourOf(availability.busyUntil)
  const next = hourOf(availability.nextBusyAt)
  const nowHour = now.getHours() + now.getMinutes() / 60
  const cells = Array.from({ length: end - start }, (_, i) => {
    const h = start + i
    const isNow = nowHour >= h && nowHour < h + 1
    const busy = (busyEnd !== null && h + 1 > nowHour && h < busyEnd) || (next !== null && !busyEnd && next >= h && next < h + 1)
    return { h, kind: busy ? 'busy' : isNow ? 'now' : '' }
  })
  const mid = start + Math.round((end - start) / 2)
  return (
    <div className="person-card-daybar" aria-hidden="true">
      <div className="person-card-cells">
        {cells.map((c) => (
          <span key={c.h} className={c.kind ? `is-${c.kind}` : undefined} />
        ))}
      </div>
      <div className="person-card-hours">
        <span>{`${String(start).padStart(2, '0')}:00`}</span>
        <span>{`${String(mid).padStart(2, '0')}:00`}</span>
        <span>{`${String(end).padStart(2, '0')}:00`}</span>
      </div>
    </div>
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
