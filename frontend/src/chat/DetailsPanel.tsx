import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router'
import { useMe } from '../api/account'
import { useCalendarEvents, type CalendarEvent } from '../api/calendar'
import { conversationPath } from '../api/conversations'
import type { Conversation } from '../api/types'
import { EventDialog } from '../calendar/EventDialog'
import { useNow } from '../calendar/useNow'
import { departmentLabel } from '../profile/details'
import { Avatar } from '../ui/Avatar'
import { CalendarIcon, CloseIcon, FileIcon, PlusIcon } from '../ui/icons'
import { ChannelIcon } from './ChannelIcon'
import { ConversationAvatar } from './ConversationAvatar'
import { setDetailsOpen, useSharedFiles } from './detailsPanelState'
import { displayName, othersIn, type MemberMap } from './names'
import { PersonCard } from './PersonCard'

const DAY = 24 * 60 * 60_000
/** 日程看今天起两周内的 */
const AHEAD_DAYS = 14
/** 成员先列这么多，多的点「查看全部」 */
const MEMBERS_SHOWN = 8

/**
 * 会话右边可以收起的详情面板（电脑上，2026-12 改版）：上面是头像和名字，下面依次是成员、这个会话的日程、最近的文件。
 * 改名字、加人、通知这些设置还在原来的群信息 / 管理频道页，面板里有链接过去
 */
export function DetailsPanel({ conversation: c, title, members, infoPath }: {
  conversation: Conversation
  title: string
  members: MemberMap
  /** 群信息 / 管理频道页的地址；私聊没有 */
  infoPath: string | null
}) {
  const { t, i18n } = useTranslation()
  const me = useMe().data!
  const navigate = useNavigate()
  const [cardFor, setCardFor] = useState<string | null>(null)
  const [newEvent, setNewEvent] = useState(false)
  const files = useSharedFiles(c.id)
  const recentFiles = files.data?.pages.flatMap((p) => p.files).slice(0, 6) ?? []

  // 日程：今天 0 点起两周，和日历页用同一份缓存
  const now = useNow()
  const today = new Date(now).setHours(0, 0, 0, 0)
  const range = useMemo(
    () => ({ from: new Date(today).toISOString(), to: new Date(today + AHEAD_DAYS * DAY).toISOString() }),
    [today],
  )
  const events = useCalendarEvents(range.from, range.to)
  const linked = (events.data ?? [])
    .filter((e) => e.conversation?.id === c.id && new Date(e.end).getTime() > now)
    .slice(0, 4)

  const others = c.type === 'dm' ? othersIn(c, me.id) : []
  const person = others[0] ? members.get(others[0]) : undefined
  const sub =
    c.type === 'dm'
      ? departmentLabel(person?.department, i18n.language)
      : t('teams.memberCount', { count: c.memberIds.length })
  const people = c.type === 'dm' ? [] : c.memberIds.slice(0, MEMBERS_SHOWN)

  return (
    <aside className="details-panel" aria-label={t('details.title')}>
      <div className="details-head">
        <h2 className="details-heading">{t('details.title')}</h2>
        <button
          type="button"
          className="icon-button icon-button-small"
          aria-label={t('details.close')}
          title={t('details.close')}
          onClick={() => setDetailsOpen(false)}
        >
          <CloseIcon />
        </button>
      </div>

      <div className="details-hero">
        {c.type === 'channel' ? (
          <span className="details-channel-icon">
            <ChannelIcon conversation={c} />
          </span>
        ) : (
          // 套一层定好大小的框：群头像的内边距是百分比，按外面一层的宽度算
          <span className="details-avatar">
            <ConversationAvatar conversation={c} members={members} meId={me.id} title={title} size={64} />
          </span>
        )}
        <p className="details-name name-wrap">{c.type === 'channel' ? `# ${title}` : title}</p>
        {sub && <p className="details-sub">{sub}</p>}
        {c.type === 'dm' && others[0] && (
          <button type="button" className="btn btn-quiet details-hero-action" onClick={() => setCardFor(others[0])}>
            {t('details.profile')}
          </button>
        )}
        {infoPath && (
          <Link to={infoPath} className="btn btn-quiet details-hero-action">
            {t(c.type === 'channel' ? 'details.channelSettings' : 'details.groupSettings')}
          </Link>
        )}
      </div>

      {people.length > 0 && (
        <section className="details-section">
          <h3 className="details-section-title">{t('details.members', { count: c.memberIds.length })}</h3>
          <ul className="details-list">
            {people.map((id) => (
              <li key={id}>
                <button type="button" className="details-row" onClick={() => setCardFor(id)}>
                  <Avatar name={displayName(members, id, t)} seed={id} size={28} src={members.get(id)?.avatarUrl ?? null} />
                  <span className="name-clip">{id === me.id ? t('details.you', { name: me.displayName }) : displayName(members, id, t)}</span>
                </button>
              </li>
            ))}
          </ul>
          {infoPath && c.memberIds.length > MEMBERS_SHOWN && (
            <Link to={infoPath} className="details-more">
              {t('details.allMembers')}
            </Link>
          )}
        </section>
      )}

      <section className="details-section">
        <div className="details-section-head">
          <h3 className="details-section-title">{t('details.schedule')}</h3>
          <button
            type="button"
            className="icon-button icon-button-small"
            aria-label={t('details.newMeeting')}
            title={t('details.newMeeting')}
            onClick={() => setNewEvent(true)}
          >
            <PlusIcon />
          </button>
        </div>
        {linked.length === 0 ? (
          <p className="details-empty">{t('details.noSchedule')}</p>
        ) : (
          <ul className="details-list">
            {linked.map((e) => (
              <li key={`${e.eventId}:${e.start}`}>
                <button
                  type="button"
                  className="details-row details-event"
                  onClick={() => navigate(`/calendar?event=${e.eventId}&date=${e.start.slice(0, 10)}`)}
                >
                  <CalendarIcon />
                  <span className="details-event-text">
                    <span className="name-clip">{e.title || t('calendar.untitled')}</span>
                    <span className="details-meta">{eventTime(e, i18n.language)}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="details-section">
        <h3 className="details-section-title">{t('details.files')}</h3>
        {!files.isPending && recentFiles.length === 0 ? (
          <p className="details-empty">{t('details.noFiles')}</p>
        ) : (
          <ul className="details-list">
            {recentFiles.map((f) => (
              <li key={f.id}>
                <button
                  type="button"
                  className="details-row details-file"
                  onClick={() => navigate(`${conversationPath(c)}?m=${f.messageId}&seq=${f.seq}`)}
                >
                  {f.thumbnail ? (
                    <img className="details-thumb" src={`/api/files/${f.id}/thumbnail`} alt="" loading="lazy" />
                  ) : (
                    <span className="details-file-icon">
                      <FileIcon />
                    </span>
                  )}
                  <span className="details-event-text">
                    <span className="name-clip" title={f.fileName}>
                      {f.fileName}
                    </span>
                    <span className="details-meta">
                      {displayName(members, f.senderId, t)} · {new Date(f.createdAt).toLocaleDateString(i18n.language)}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <PersonCard userId={cardFor ?? ''} open={cardFor !== null} onClose={() => setCardFor(null)} />
      {newEvent && (
        <EventDialog initialConversationId={c.id} onClose={() => setNewEvent(false)} onSaved={() => setNewEvent(false)} />
      )}
    </aside>
  )
}

/** 「12月10日 周四 14:00」；全天的只写日期 */
function eventTime(e: CalendarEvent, lang: string) {
  const start = new Date(e.start)
  const day = start.toLocaleDateString(lang, { month: 'short', day: 'numeric', weekday: 'short' })
  if (e.allDay) return day
  return `${day} ${start.toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' })}`
}
