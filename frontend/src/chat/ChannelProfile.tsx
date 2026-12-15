import { useQueryClient } from '@tanstack/react-query'
import { useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router'
import { useMe } from '../api/account'
import { setNotifyLevel, upsertConversation, useConversationList, usePinnedMessages, usePresence, statusOf } from '../api/conversations'
import type { Conversation, NotifyLevel } from '../api/types'
import { useCurrentTeam } from '../teams/useCurrentTeam'
import { ArrowLeftIcon, BellIcon, BellOffIcon, CheckIcon, ChevronRightIcon, TopicsIcon, UsersIcon } from '../ui/icons'
import { Sheet } from '../ui/Sheet'
import { ChannelIcon } from './ChannelIcon'
import { ChannelFiles, PinsTab } from './ConvoTabs'
import { ChatPeople } from './imageGallery'
import { topicsOf } from './listRules'
import type { MemberMap } from './names'
import { LinkRows, MediaGrid } from './SharedContent'

type Section = 'media' | 'files' | 'links' | 'pins'
const SECTIONS: Section[] = ['media', 'files', 'links', 'pins']
const LEVELS: NotifyLevel[] = ['all', 'mentions', 'none']

/**
 * 手机上频道的资料页（像 Telegram 点 ⋯ 进去的那页）：频道头像和名字，一张设置卡（通知、成员、话题），
 * 下面分页看媒体、文件、链接、置顶。整页换掉聊天（地址 ?tab=profile），返回回到聊天。
 * 离开、删除这些不常用的放在右上角（actions，和聊天头部 ⋯ 是同一份菜单）
 */
export function ChannelProfile({ conversation: c, members, back, backState, actions, onMembers }: {
  conversation: Conversation
  members: MemberMap
  /** 返回去哪（这个频道的聊天） */
  back: string
  backState?: unknown
  /** 右上角的「更多操作」 */
  actions: ReactNode
  /** 点「成员」：去管理频道页 */
  onMembers: () => void
}) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const client = useQueryClient()
  const team = useCurrentTeam()
  const meId = useMe().data?.id
  const people = useMemo(() => (meId ? { members, meId } : null), [members, meId])
  const topics = topicsOf(useConversationList(c.teamId).data ?? [], c.id)
  const pins = usePinnedMessages(c.id, true).length
  const presence = usePresence().data
  const online = c.memberIds.filter((id) => statusOf(presence, id) === 'online').length
  const [section, setSection] = useState<Section>('media')
  const [sheet, setSheet] = useState<'notify' | 'topics' | null>(null)

  const changeNotify = (level: NotifyLevel) => {
    if (level === c.notifyLevel) return
    void setNotifyLevel(c.id, level)
      .then((updated) => upsertConversation(client, updated))
      .catch(() => undefined)
  }

  return (
    <div className="convo channel-profile">
      <header className="convo-head cinfo-head">
        <Link to={back} state={backState} className="icon-button icon-button-small convo-back" data-app-back aria-label={t('common.back')}>
          <ArrowLeftIcon />
        </Link>
        <h1 className="cinfo-head-title">{t('chat.profile.title')}</h1>
        {actions}
      </header>
      <ChatPeople value={people}>
        <div className="cinfo-scroll">
          <div className="cinfo-hero">
            <span className="cinfo-icon" aria-hidden="true">
              <ChannelIcon conversation={c} className="cinfo-icon-glyph" />
            </span>
            <p className="cinfo-name name-clip">{c.name}</p>
            <p className="cinfo-sub">
              {team && team.id === c.teamId ? `${team.name} · ` : ''}
              {t('chat.onlineCount', { total: c.memberIds.length, online })}
            </p>
            {c.topic && <p className="cinfo-about">{c.topic}</p>}
          </div>

          <div className="cinfo-card">
            <button type="button" className="cinfo-row" onClick={() => setSheet('notify')}>
              <span className="cinfo-row-icon is-notify">{c.notifyLevel === 'none' ? <BellOffIcon /> : <BellIcon />}</span>
              <span className="cinfo-row-label">{t('chat.profile.notifications')}</span>
              <span className="cinfo-row-value">{t(`chat.notify.${c.notifyLevel}`)}</span>
              <ChevronRightIcon className="cinfo-row-chevron" />
            </button>
            <button type="button" className="cinfo-row" onClick={onMembers}>
              <span className="cinfo-row-icon is-members"><UsersIcon /></span>
              <span className="cinfo-row-label">{t('chat.profile.members')}</span>
              <span className="cinfo-row-value">{c.memberIds.length}</span>
              <ChevronRightIcon className="cinfo-row-chevron" />
            </button>
            {topics.length > 0 && (
              <button type="button" className="cinfo-row" onClick={() => setSheet('topics')}>
                <span className="cinfo-row-icon is-topics"><TopicsIcon /></span>
                <span className="cinfo-row-label">{t('chat.profile.topics')}</span>
                <span className="cinfo-row-value">{topics.length}</span>
                <ChevronRightIcon className="cinfo-row-chevron" />
              </button>
            )}
          </div>

          <div className="shared-switch cinfo-switch" role="tablist" aria-label={t('shared.label')}>
            {SECTIONS.map((key) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={section === key}
                className={`shared-switch-item${section === key ? ' is-current' : ''}`}
                onClick={() => setSection(key)}
              >
                {key === 'pins' ? t('chat.tabs.pins') : t(`shared.${key}`)}
                {key === 'pins' && pins > 0 && <span className="cinfo-switch-count">{pins}</span>}
              </button>
            ))}
          </div>
          <div className="cinfo-section" role="tabpanel" aria-label={sectionLabel(section, t)}>
            {section === 'media' && <MediaGrid conversation={c} />}
            {section === 'files' && <ChannelFiles conversation={c} members={members} onlyFiles />}
            {section === 'links' && <LinkRows conversation={c} members={members} />}
            {section === 'pins' && <PinsTab conversation={c} members={members} />}
          </div>
        </div>
      </ChatPeople>

      <Sheet open={sheet === 'notify'} onClose={() => setSheet(null)} side="bottom" label={t('chat.profile.notifications')}>
        <p className="sheet-title">{t('chat.profile.notifications')}</p>
        <div className="me-list">
          {LEVELS.map((level) => (
            <button
              key={level}
              type="button"
              className="me-row"
              aria-pressed={level === c.notifyLevel}
              onClick={() => {
                setSheet(null)
                changeNotify(level)
              }}
            >
              {level === 'none' ? <BellOffIcon /> : <BellIcon />}
              {t(`chat.notify.${level}`)}
              {level === c.notifyLevel && <CheckIcon className="more-check" />}
            </button>
          ))}
        </div>
      </Sheet>
      <Sheet open={sheet === 'topics'} onClose={() => setSheet(null)} side="bottom" label={t('topics.listTitle')}>
        <p className="sheet-title">{t('topics.listTitle')}</p>
        <div className="me-list">
          {topics.map((x) => (
            <button
              key={x.id}
              type="button"
              className="me-row"
              onClick={() => {
                setSheet(null)
                navigate(`/t/${x.teamId}/c/${x.id}`)
              }}
            >
              <ChannelIcon conversation={x} />
              <span className="name-clip">{x.name}</span>
              {x.unreadCount > 0 && <span className="cinfo-row-value">{x.unreadCount > 99 ? '99+' : x.unreadCount}</span>}
            </button>
          ))}
        </div>
      </Sheet>
    </div>
  )
}

const sectionLabel = (section: Section, t: (k: string) => string) => (section === 'pins' ? t('chat.tabs.pins') : t(`shared.${section}`))
