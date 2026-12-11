import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { useCalendarEvents } from '../api/calendar'
import { conversationPath, usePinnedMessages } from '../api/conversations'
import type { Conversation } from '../api/types'
import { EventDialog } from '../calendar/EventDialog'
import { useNow } from '../calendar/useNow'
import { Avatar } from '../ui/Avatar'
import { CalendarIcon, ChatIcon, FileIcon, PinIcon, PlusIcon } from '../ui/icons'
import { EmojiText } from './EmojiImg'
import { useSharedFiles } from './detailsPanelState'
import { SharedContent } from './SharedContent'
import { DriveBrowser } from '../files/drive/DriveViews'
import '../styles/files.css'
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

/** 手机上频道头部下面的一排：聊天、文件、置顶 */
export function ConvoSegments({ tab, onChange }: { tab: ConvoTab; onChange: (tab: ConvoTab) => void }) {
  const { t } = useTranslation()
  const keys: ConvoTab[] = ['messages', 'files', 'pins']
  return (
    <div className="convo-segments" role="tablist" aria-label={t('chat.tabs.label')}>
      {keys.map((key) => (
        <button key={key} type="button" role="tab" aria-selected={tab === key} className={`convo-segment${tab === key ? ' is-current' : ''}`} onClick={() => onChange(key)}>
          {t(key === 'messages' ? 'chat.tabs.chat' : `chat.tabs.${key}`)}
        </button>
      ))}
    </div>
  )
}

/** 频道的「文件」分页：上面切换「频道文件」（大家一起放的文件库）和「聊天里发过的」 */
function ChannelFiles({ conversation: c, members }: { conversation: Conversation; members: MemberMap }) {
  const { t } = useTranslation()
  const [part, setPart] = useState<'library' | 'chat'>('library')
  return (
    <div className="channel-files">
      <div className="shared-switch channel-files-switch" role="tablist" aria-label={t('drive.channelFiles')}>
        {(['library', 'chat'] as const).map((key) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={part === key}
            className={`shared-switch-item${part === key ? ' is-current' : ''}`}
            onClick={() => setPart(key)}
          >
            {t(key === 'library' ? 'drive.channelFiles' : 'drive.sentInChat')}
          </button>
        ))}
      </div>
      {part === 'library' ? <DriveBrowser key={c.id} folderId={null} channelId={c.id} embedded /> : <SharedContent conversation={c} members={members} />}
    </div>
  )
}

/** 选了「文件」「置顶」「日程」时，消息列表的位置换成这一页 */
export function ConvoTabPanel({ conversation: c, tab, members }: { conversation: Conversation; tab: ConvoTab; members: MemberMap }) {
  return (
    <div className="convo-tab-panel" role="tabpanel">
      {tab === 'files' && (c.type === 'channel' && !c.parentId ? <ChannelFiles conversation={c} members={members} /> : <SharedContent conversation={c} members={members} />)}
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
