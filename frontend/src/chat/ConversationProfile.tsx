import { useQueryClient } from '@tanstack/react-query'
import { useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router'
import { useMe } from '../api/account'
import { setNotifyLevel, upsertConversation, useConversationList } from '../api/conversations'
import type { Conversation, NotifyLevel } from '../api/types'
import { ArrowLeftIcon, BellIcon, BellOffIcon, CheckIcon, ChevronRightIcon, HashIcon, LockIcon, TopicsIcon, UserIcon, UsersIcon } from '../ui/icons'
import { Sheet } from '../ui/Sheet'
import { ChannelIcon } from './ChannelIcon'
import { ConversationAvatar } from './ConversationAvatar'
import { ChannelFiles } from './ConvoTabs'
import { ChatPeople } from './imageGallery'
import { topicsOf } from './listRules'
import type { MemberMap } from './names'
import { FileRows, LinkRows, MediaSection } from './SharedContent'
import { useSharedFiles } from './detailsPanelState'

type Section = 'media' | 'files' | 'links'
// 置顶不在这里：在聊天顶部的置顶横幅右边打开（像 Telegram）
const SECTIONS: Section[] = ['media', 'files', 'links']
const LEVELS: NotifyLevel[] = ['all', 'mentions', 'none']

/**
 * 手机上点会话头部 ⋯ 进来的资料页（像 Telegram）：频道、话题、小群、私聊、「我的笔记」都是这一页。
 * 上面是头像和名字，一张设置卡（通知；频道和小群有成员，频道有话题，私聊能看对方资料），
 * 下面分页看媒体、文件、链接（置顶消息在聊天顶部的横幅里打开）。整页换掉聊天（地址 ?tab=profile），返回回到聊天。
 * 置顶、退出、删除这些不常用的放在右上角（actions，和电脑上 ⋯ 是同一份菜单）
 */
export function ConversationProfile({ conversation: c, members, title, sub, back, backState, actions, onMembers, onPerson }: {
  conversation: Conversation
  members: MemberMap
  /** 会话名（私聊是对方名字） */
  title: string
  /** 名字下面一行：人数和在线、对方在不在线、所属频道 */
  sub: string
  /** 返回去哪（这个会话的聊天） */
  back: string
  backState?: unknown
  /** 右上角的「更多操作」 */
  actions: ReactNode
  /** 点「成员」：频道去管理频道页，小群去群信息页；没有就不显示这一行 */
  onMembers?: () => void
  /** 私聊点「个人资料」：打开对方的资料卡 */
  onPerson?: () => void
}) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const client = useQueryClient()
  const meId = useMe().data?.id ?? ''
  const people = useMemo(() => (meId ? { members, meId } : null), [members, meId])
  const channelRoot = c.type === 'channel' && !c.parentId
  const isChannelLike = c.type === 'channel'
  const siblings = useConversationList(channelRoot ? c.teamId : null).data
  const topics = channelRoot ? topicsOf(siblings ?? [], c.id) : []
  const [section, setSection] = useState<Section>('media')
  const mediaCount = useSharedFiles(c.id, true, 'media').data?.pages[0]?.total
  const [sheet, setSheet] = useState<'notify' | 'topics' | null>(null)
  const kind = c.type === 'channel' ? (c.parentId ? 'topic' : 'channel') : c.type
  const notify = c.type !== 'self'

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
        <h1 className="cinfo-head-title">{t(`chat.profile.${kind}`)}</h1>
      </header>
      <ChatPeople value={people}>
        <div className="cinfo-scroll">
          <div className="cinfo-hero">
            <span className={`cinfo-icon${isChannelLike ? '' : ' is-avatar'}`} aria-hidden="true">
              {isChannelLike ? (
                // 和「管理频道」页同一个图标：私密频道是锁，别的是 #（话题有自己的表情或图标）
                <ChannelIcon
                  conversation={c}
                  className="cinfo-icon-glyph"
                  fallback={channelRoot ? (c.isPrivate && !c.isDefault ? <LockIcon width={40} height={40} /> : <HashIcon width={44} height={44} />) : undefined}
                />
              ) : (
                <ConversationAvatar conversation={c} members={members} meId={meId} title={title} size={84} />
              )}
            </span>
            <p className="cinfo-name name-clip">{isChannelLike ? c.name : title}</p>
            {sub && <p className="cinfo-sub">{sub}</p>}
            {c.type !== 'dm' && c.topic && <p className="cinfo-about">{c.topic}</p>}
          </div>
          {/* 新话题、置顶、加人、退出……一排按钮（以前藏在右上角的 ⋯ 里） */}
          {actions}

          {(notify || onMembers || onPerson || topics.length > 0) && (
            <div className="cinfo-card">
              {onPerson && (
                <button type="button" className="cinfo-row" onClick={onPerson}>
                  <span className="cinfo-row-icon is-members"><UserIcon /></span>
                  <span className="cinfo-row-label">{t('chat.profile.person')}</span>
                  <ChevronRightIcon className="cinfo-row-chevron" />
                </button>
              )}
              {notify && (
                <button type="button" className="cinfo-row" onClick={() => setSheet('notify')}>
                  <span className="cinfo-row-icon is-notify">{c.notifyLevel === 'none' ? <BellOffIcon /> : <BellIcon />}</span>
                  <span className="cinfo-row-label">{t('chat.profile.notifications')}</span>
                  <span className="cinfo-row-value">{t(`chat.notify.${c.notifyLevel}`)}</span>
                  <ChevronRightIcon className="cinfo-row-chevron" />
                </button>
              )}
              {onMembers && (
                <button type="button" className="cinfo-row" onClick={onMembers}>
                  <span className="cinfo-row-icon is-members"><UsersIcon /></span>
                  <span className="cinfo-row-label">{t('chat.profile.members')}</span>
                  <span className="cinfo-row-value">{c.memberIds.length}</span>
                  <ChevronRightIcon className="cinfo-row-chevron" />
                </button>
              )}
              {topics.length > 0 && (
                <button type="button" className="cinfo-row" onClick={() => setSheet('topics')}>
                  <span className="cinfo-row-icon is-topics"><TopicsIcon /></span>
                  <span className="cinfo-row-label">{t('chat.profile.topics')}</span>
                  <span className="cinfo-row-value">{topics.length}</span>
                  <ChevronRightIcon className="cinfo-row-chevron" />
                </button>
              )}
            </div>
          )}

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
                {sectionLabel(key, t)}
                {key === 'media' && !!mediaCount && <span className="shared-switch-count">{mediaCount}</span>}
              </button>
            ))}
          </div>
          <div className="cinfo-section" role="tabpanel" aria-label={sectionLabel(section, t)}>
            {section === 'media' && <MediaSection key={c.id} conversation={c} members={members} />}
            {section === 'files' && (channelRoot
              ? <ChannelFiles conversation={c} members={members} onlyFiles />
              : <FileRows conversation={c} members={members} kind="files" />)}
            {section === 'links' && <LinkRows conversation={c} members={members} />}
          </div>
        </div>
      </ChatPeople>

      {notify && (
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
      )}
      {topics.length > 0 && (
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
      )}
    </div>
  )
}

const sectionLabel = (section: Section, t: (k: string) => string) => t(`shared.${section}`)
