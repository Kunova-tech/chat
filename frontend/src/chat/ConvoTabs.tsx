import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { useCalendarEvents } from '../api/calendar'
import { conversationPath, usePinnedMessages } from '../api/conversations'
import { formatSize } from '../api/files'
import type { Conversation } from '../api/types'
import { EventDialog } from '../calendar/EventDialog'
import { useNow } from '../calendar/useNow'
import { Avatar } from '../ui/Avatar'
import { CalendarIcon, ChatIcon, FileIcon, PinIcon, PlusIcon } from '../ui/icons'
import { EmojiText } from './EmojiImg'
import { useSharedFiles } from './detailsPanelState'
import { displayName, type MemberMap } from './names'
import { CONVO_TABS, type ConvoTab } from './convoTab'


/**
 * 会话头部标题右边的一排分页（2026-12 改版草图）：消息（频道叫「帖子」）、文件 N、置顶 N、日程。
 * 选中的分页记在地址的 ?tab= 里，刷新、返回都还在。
 * 聊天栏窄的时候（开着详情面板、窗口不宽）只显示图标，字藏起来给读屏用，鼠标停上去有提示，头部还是一行
 */
const TAB_ICONS = { messages: ChatIcon, files: FileIcon, pins: PinIcon, schedule: CalendarIcon } as const

export function ConvoTabBar({ conversation: c, tab, onChange }: {
  conversation: Conversation
  tab: ConvoTab
  onChange: (tab: ConvoTab) => void
}) {
  const { t } = useTranslation()
  const files = useSharedFiles(c.id)
  const fileCount = files.data?.pages[0]?.total ?? null
  const pins = usePinnedMessages(c.id, true).length
  const label = (key: ConvoTab) =>
    t(`chat.tabs.${key}`)
  const count = (key: ConvoTab) => (key === 'files' ? fileCount : key === 'pins' ? pins : null)
  return (
    <div className="convo-tabs" role="tablist" aria-label={t('chat.tabs.label')}>
      {CONVO_TABS.map((key) => {
        const Icon = TAB_ICONS[key]
        return (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            className={`convo-tab${tab === key ? ' is-current' : ''}`}
            title={label(key)}
            onClick={() => onChange(key)}
          >
            <Icon className="convo-tab-glyph" aria-hidden />
            <span className="convo-tab-label">{label(key)}</span>
            {!!count(key) && <span className="convo-tab-count">{count(key)}</span>}
          </button>
        )
      })}
    </div>
  )
}

/** 选了「文件」「置顶」「日程」时，消息列表的位置换成这一页 */
export function ConvoTabPanel({ conversation: c, tab, members }: { conversation: Conversation; tab: ConvoTab; members: MemberMap }) {
  return (
    <div className="convo-tab-panel" role="tabpanel">
      {tab === 'files' && <FilesTab conversation={c} members={members} />}
      {tab === 'pins' && <PinsTab conversation={c} members={members} />}
      {tab === 'schedule' && <ScheduleTab conversation={c} />}
    </div>
  )
}

/** 回到「消息」并跳到那一条 */
function useJump(c: Conversation) {
  const navigate = useNavigate()
  return (messageId: string, seq: number) => navigate(`${conversationPath(c)}?m=${messageId}&seq=${seq}`)
}

function FilesTab({ conversation: c, members }: { conversation: Conversation; members: MemberMap }) {
  const { t, i18n } = useTranslation()
  const files = useSharedFiles(c.id)
  const jump = useJump(c)
  const list = files.data?.pages.flatMap((p) => p.files) ?? []
  if (files.isPending) return null
  if (list.length === 0) return <p className="convo-tab-empty">{t('details.noFiles')}</p>
  return (
    <>
      <ul className="convo-tab-list">
        {list.map((f) => (
          <li key={f.id}>
            <button type="button" className="convo-tab-row" onClick={() => jump(f.messageId, f.seq)}>
              {f.thumbnail ? (
                <img className="convo-tab-thumb" src={`/api/files/${f.id}/thumbnail`} alt="" loading="lazy" />
              ) : (
                <span className="convo-tab-icon">
                  <FileIcon />
                </span>
              )}
              <span className="convo-tab-text">
                <span className="name-clip" title={f.fileName}>{f.fileName}</span>
                <span className="convo-tab-meta">
                  {displayName(members, f.senderId, t)} · {new Date(f.createdAt).toLocaleDateString(i18n.language)} ·{' '}
                  {formatSize(f.size, i18n.language)}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      {files.hasNextPage && (
        <button type="button" className="btn btn-quiet convo-tab-more" disabled={files.isFetchingNextPage} onClick={() => void files.fetchNextPage()}>
          {t('details.moreFiles')}
        </button>
      )}
    </>
  )
}

function PinsTab({ conversation: c, members }: { conversation: Conversation; members: MemberMap }) {
  const { t, i18n } = useTranslation()
  const pins = usePinnedMessages(c.id, true)
  const jump = useJump(c)
  if (pins.length === 0) return <p className="convo-tab-empty">{t('details.noPins')}</p>
  return (
    <ul className="convo-tab-list">
      {pins.map((p) => (
        <li key={p.messageId}>
          <button type="button" className="convo-tab-row" onClick={() => jump(p.messageId, p.seq)}>
            <Avatar name={displayName(members, p.senderId, t)} seed={p.senderId} size={36} src={members.get(p.senderId)?.avatarUrl ?? null} />
            <span className="convo-tab-text">
              <span className="convo-tab-meta">
                <PinIcon width={12} height={12} /> {displayName(members, p.senderId, t)} ·{' '}
                {new Date(p.createdAt).toLocaleDateString(i18n.language)}
              </span>
              <span className="convo-tab-excerpt">
                <EmojiText text={p.excerpt} />
              </span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  )
}

const DAY = 24 * 60 * 60_000

function ScheduleTab({ conversation: c }: { conversation: Conversation }) {
  const { t, i18n } = useTranslation()
  const navigate = useNavigate()
  const [creating, setCreating] = useState(false)
  const now = useNow()
  const today = new Date(now).setHours(0, 0, 0, 0)
  const range = useMemo(() => ({ from: new Date(today).toISOString(), to: new Date(today + 60 * DAY).toISOString() }), [today])
  const events = useCalendarEvents(range.from, range.to)
  const linked = (events.data ?? []).filter((e) => e.conversation?.id === c.id && new Date(e.end).getTime() > now)
  return (
    <>
      <div className="convo-tab-toolbar">
        <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>
          <PlusIcon /> {t('details.newMeeting')}
        </button>
      </div>
      {events.isSuccess && linked.length === 0 && <p className="convo-tab-empty">{t('details.noScheduleLong')}</p>}
      <ul className="convo-tab-list">
        {linked.map((e) => {
          const start = new Date(e.start)
          const day = start.toLocaleDateString(i18n.language, { month: 'short', day: 'numeric', weekday: 'short' })
          const hm = (d: Date) => d.toLocaleTimeString(i18n.language, { hour: '2-digit', minute: '2-digit' })
          return (
            <li key={`${e.eventId}:${e.start}`}>
              <button
                type="button"
                className="convo-tab-row"
                onClick={() => navigate(`/calendar?event=${e.eventId}&date=${e.start.slice(0, 10)}`)}
              >
                <span className="convo-tab-icon">
                  <CalendarIcon />
                </span>
                <span className="convo-tab-text">
                  <span className="name-clip">{e.title || t('calendar.untitled')}</span>
                  <span className="convo-tab-meta">
                    {e.allDay ? day : `${day} ${hm(start)} – ${hm(new Date(e.end))}`}
                    {e.online && ` · ${t('chat.meeting.online')}`}
                  </span>
                </span>
              </button>
            </li>
          )
        })}
      </ul>
      {creating && (
        <EventDialog initialConversationId={c.id} onClose={() => setCreating(false)} onSaved={() => setCreating(false)} />
      )}
    </>
  )
}
