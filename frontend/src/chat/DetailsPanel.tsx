import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { useMe } from '../api/account'
import { useCalendarEvents, useRespondToEvent, type CalendarEvent } from '../api/calendar'
import { conversationPath, usePinnedMessages } from '../api/conversations'
import type { Conversation } from '../api/types'
import { EventDialog } from '../calendar/EventDialog'
import { useNow } from '../calendar/useNow'
import { departmentLabel } from '../profile/details'
import { Avatar } from '../ui/Avatar'
import { CloseIcon, FileIcon, PlusIcon } from '../ui/icons'
import { setDetailsOpen, useSharedFiles } from './detailsPanelState'
import { DmProfile, PinnedSection, SharedFileRow } from './DetailsProfile'
import { displayName, type MemberMap } from './names'
import { PersonCard } from './PersonCard'

const DAY = 24 * 60 * 60_000
/** 「接下来」看今天起两周内的 */
const AHEAD_DAYS = 14
/** 成员先列这么多，多的去群信息 / 管理频道页看 */
const MEMBERS_SHOWN = 8
/** 最近文件列几个，多的点「全部 N」切到「文件」分页 */
const FILES_SHOWN = 4

/**
 * 会话右边可以收起的详情面板（电脑上，2026-12 改版草图）：
 * 「接下来」是两周内关联这里的第一个会议（参加的人、「加入」），下面是成员（右边写部门）和最近文件。
 * 改名字、加人、通知这些设置还在群信息 / 管理频道页，「添加」链接过去。
 * 私聊不一样（像 Teams 的 Employee Profile）：标题「个人资料」，最上面是对方的资料（部门、邮箱、电话，语音视频按钮），
 * 然后「共享的文件」（带类型、大小和下载按钮）、「置顶消息」；不列成员，「接下来」有会议时才出现
 */
export function DetailsPanel({ conversation: c, members, infoPath }: {
  conversation: Conversation
  title: string
  members: MemberMap
  /** 群信息 / 管理频道页的地址；私聊没有 */
  infoPath: string | null
}) {
  const { t, i18n } = useTranslation()
  const me = useMe().data!
  const navigate = useNavigate()
  const [, setParams] = useSearchParams()
  const [cardFor, setCardFor] = useState<string | null>(null)
  const [newEvent, setNewEvent] = useState(false)
  const files = useSharedFiles(c.id)
  const recentFiles = files.data?.pages.flatMap((p) => p.files).slice(0, FILES_SHOWN) ?? []
  const fileTotal = files.data?.pages[0]?.total ?? recentFiles.length

  // 接下来：今天 0 点起两周，和日历页用同一份缓存
  const now = useNow()
  const today = new Date(now).setHours(0, 0, 0, 0)
  const range = useMemo(
    () => ({ from: new Date(today).toISOString(), to: new Date(today + AHEAD_DAYS * DAY).toISOString() }),
    [today],
  )
  const events = useCalendarEvents(range.from, range.to)
  const next = (events.data ?? []).find((e) => e.conversation?.id === c.id && new Date(e.end).getTime() > now)

  const isDm = c.type === 'dm'
  const other = isDm ? (c.memberIds.find((id) => id !== me.id) ?? null) : null
  const pins = usePinnedMessages(c.id, isDm)
  const people = c.memberIds.slice(0, MEMBERS_SHOWN)
  const lang = i18n.language
  const openEvent = (e: CalendarEvent) => navigate(`/calendar?event=${e.eventId}&date=${e.start.slice(0, 10)}`)

  return (
    <aside className="details-panel" aria-label={t('details.title')}>
      <div className="details-head">
        <h2 className="details-heading">{t(c.type === 'channel' ? 'details.channelPanelTitle' : isDm ? 'details.profileTitle' : 'details.panelTitle')}</h2>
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

      {other && <DmProfile userId={other} conversationId={c.id} onOpenCard={() => setCardFor(other)} />}

      {(!isDm || next) && <section className="details-section">
        <div className="details-section-head">
          <h3 className="details-section-title">{t('details.upNext')}</h3>
          <button
            type="button"
            className="details-link"
            aria-label={t('details.newMeeting')}
            title={t('details.newMeeting')}
            onClick={() => setNewEvent(true)}
          >
            <PlusIcon width={14} height={14} />
          </button>
        </div>
        {next ? (
          <UpNext event={next} members={members} lang={lang} onOpen={() => openEvent(next)} />
        ) : (
          <p className="details-empty">{t('details.noSchedule')}</p>
        )}
      </section>}

      {/* 「我的笔记」只有自己，私聊上面是对方的资料，都不列成员 */}
      {c.type !== 'self' && !isDm && <section className="details-section">
        <div className="details-section-head">
          <h3 className="details-section-title">{t('details.members', { count: c.memberIds.length })}</h3>
          {infoPath && (
            <Link to={infoPath} className="details-link">
              {t('details.addMember')}
            </Link>
          )}
        </div>
        <ul className="details-list">
          {people.map((id) => (
            <li key={id}>
              <button type="button" className="details-row" onClick={() => setCardFor(id)}>
                <Avatar name={displayName(members, id, t)} seed={id} size={32} src={members.get(id)?.avatarUrl ?? null} />
                {/* 名字一行、部门在下面一行小字：部门很长（「TECHNOLOGY DEPARTMENT」）时也不把名字挤成「HON…」 */}
                <span className="details-event-text details-member-text">
                  <span className="name-clip">{id === me.id ? t('details.you', { name: me.displayName }) : displayName(members, id, t)}</span>
                  {departmentLabel(members.get(id)?.department, lang) && (
                    <span className="details-meta name-clip">{departmentLabel(members.get(id)?.department, lang)}</span>
                  )}
                </span>
              </button>
            </li>
          ))}
        </ul>
        {infoPath && c.memberIds.length > MEMBERS_SHOWN && (
          <Link to={infoPath} className="details-more">
            {t('details.allMembers')}
          </Link>
        )}
      </section>}

      <section className="details-section">
        <div className="details-section-head">
          <h3 className="details-section-title">{t(isDm ? 'details.sharedFiles' : 'details.files')}</h3>
          {fileTotal > 0 && (
            <button type="button" className="details-link" onClick={() => setParams({ tab: 'files' })}>
              {isDm ? t('details.viewAll') : t('details.allFiles', { count: fileTotal })}
            </button>
          )}
        </div>
        {!files.isPending && recentFiles.length === 0 ? (
          <p className="details-empty">{t('details.noFiles')}</p>
        ) : (
          <ul className="details-list">
            {recentFiles.map((f) => isDm ? (
              <SharedFileRow
                key={f.id}
                file={f}
                when={shortDay(f.createdAt, lang, t('chat.today'))}
                onOpen={() => navigate(`${conversationPath(c)}?m=${f.messageId}&seq=${f.seq}`)}
              />
            ) : (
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
                      {displayName(members, f.senderId, t)} · {shortDay(f.createdAt, lang, t('chat.today'))}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {isDm && <PinnedSection pins={pins} members={members} lang={lang} />}

      <PersonCard userId={cardFor ?? ''} open={cardFor !== null} onClose={() => setCardFor(null)} />
      {newEvent && (
        <EventDialog initialConversationId={c.id} onClose={() => setNewEvent(false)} onSaved={() => setNewEvent(false)} />
      )}
    </aside>
  )
}

/** 「接下来」那张卡片：标题、时间和「视频会议」，参加的人的小头像和人数，右边「加入」 */
function UpNext({ event: e, members, lang, onOpen }: { event: CalendarEvent; members: MemberMap; lang: string; onOpen: () => void }) {
  const { t } = useTranslation()
  const respond = useRespondToEvent()
  const going = [e.organizer.id, ...e.attendees.filter((a) => a.response !== 'declined').map((a) => a.userId)]
  const start = new Date(e.start)
  const hm = (d: Date) => d.toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' })
  const day = start.toLocaleDateString(lang, { month: 'short', day: 'numeric', weekday: 'short' })
  const join = () => {
    if (e.myResponse === 'pending') respond.mutate({ eventId: e.eventId, response: 'accepted' })
    else onOpen()
  }
  return (
    <div className="details-upnext">
      <button type="button" className="details-upnext-text" onClick={onOpen}>
        <span className="details-upnext-title name-clip">{e.title || t('calendar.untitled')}</span>
        <span className="details-meta">
          {e.allDay ? day : `${day} ${hm(start)} – ${hm(new Date(e.end))}`}
          {e.online && ` · ${t('chat.meeting.online')}`}
        </span>
      </button>
      <div className="details-upnext-foot">
        <span className="details-upnext-people" aria-hidden="true">
          {going.slice(0, 3).map((id) => (
            <Avatar key={id} name={displayName(members, id, t)} seed={id} size={20} src={members.get(id)?.avatarUrl ?? null} />
          ))}
        </span>
        <span className="details-meta">{t('details.going', { count: going.length })}</span>
        <button type="button" className="btn btn-primary details-upnext-join" disabled={respond.isPending} onClick={join}>
          {e.myResponse === 'accepted' ? t('chat.meeting.joined') : e.myResponse === 'pending' ? t('details.join') : t('chat.meeting.view')}
        </button>
      </div>
    </div>
  )
}

/** 今天的写「今天」，别的写几月几日 */
function shortDay(iso: string, lang: string, todayText: string) {
  const d = new Date(iso)
  if (d.toDateString() === new Date().toDateString()) return todayText
  return d.toLocaleDateString(lang, { month: 'numeric', day: 'numeric' })
}
