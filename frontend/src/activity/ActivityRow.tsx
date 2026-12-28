import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { markActivityRead, readLocally, activityKey, type ActivityItem, type ActivityKind } from '../api/activity'
import { Emoji, EmojiText } from '../chat/EmojiImg'
import { Avatar } from '../ui/Avatar'
import { AtIcon, CalendarIcon, CommentIcon, FolderIcon, GiftIcon, ReplyIcon, UsersIcon } from '../ui/icons'
import { formatDateTime, formatListTime, formatDate, teamInitials } from '../lib/format'
import '../styles/releases.css'
import { activityAction, activityDetail, activityPath, activityWho } from './activityText'

/** 头像右下角那个小标记：@、回复箭头、表情本身、日历、团队 */
function KindMark({ kind, emoji }: { kind: ActivityKind; emoji: string | null }) {
  return (
    <span className={`activity-kind activity-kind-${kind}`} aria-hidden="true">
      {kind === 'mention' && <AtIcon width={11} height={11} />}
      {kind === 'reply' && <ReplyIcon width={11} height={11} />}
      {kind === 'reaction' && <span className="activity-kind-emoji">{emoji && <Emoji emoji={emoji} />}</span>}
      {kind === 'calendar_invite' && <CalendarIcon width={11} height={11} />}
      {kind === 'team_added' && <UsersIcon width={11} height={11} />}
      {kind === 'file_shared' && <FolderIcon width={11} height={11} />}
      {kind === 'file_comment' && <CommentIcon width={11} height={11} />}
    </span>
  )
}

/**
 * 一条动态，像 Teams：头像（带种类标记）右边三行：名字和时间、做了什么（和未读小圆点）、消息开头。
 * 每行各自截断，名字再长也看得到做了什么。没读的字加粗。点一下标已读并打开
 */
export function ActivityRow({ item, also = [], where, mobile }: {
  item: ActivityItem
  /** 并进这一行的同类动态（几个人回应了同一条消息） */
  also?: ActivityItem[]
  where: string | null
  mobile: boolean
}) {
  const { t, i18n } = useTranslation()
  const client = useQueryClient()
  const who = also.length > 0 ? t('activity.andOthers', { name: activityWho(item, t), count: also.length + 1 }) : activityWho(item, t)
  const read = item.read && also.every((x) => x.read)
  const action = activityAction(item, where, t)
  const detail = activityDetail(
    item,
    (iso, allDay) => (allDay ? formatDate(iso, i18n.language) : formatDateTime(iso, i18n.language)),
    t,
    i18n.language,
  )
  const time = formatListTime(item.createdAt, i18n.language, t('chat.yesterday'))
  const path = activityPath(item, mobile)
  const person = item.actor?.displayName ?? item.team?.name ?? '?'

  const open = () => {
    // 先在本地标已读，再告诉服务器；失败了就重新拉，不骗人。合并的几条一起标
    for (const x of [item, ...also]) {
      if (x.read) continue
      readLocally(client, x.id)
      void markActivityRead(x.id).catch(() => client.invalidateQueries({ queryKey: activityKey }))
    }
  }

  const content = (
    <>
      <span className="activity-avatar">
        {item.kind === 'release' ? (
          <span className="activity-release" aria-hidden="true">
            <GiftIcon />
          </span>
        ) : item.actor ? (
          <Avatar name={person} seed={item.actor.id} size={mobile ? 40 : 32} src={item.actor.avatarUrl} />
        ) : (
          <Avatar name={person} text={teamInitials(person)} seed={item.team?.id} size={mobile ? 40 : 32} />
        )}
        {item.kind !== 'release' && <KindMark kind={item.kind} emoji={item.emoji} />}
      </span>
      <span className="activity-text">
        {/* 草图：第一行「林晓 在 官网改版小组 提到了你」和时间，第二行消息开头和未读小圆点 */}
        <span className="activity-line">
          <span className="activity-headline">
            <span className="activity-who">{who}</span>{' '}
            <span className="activity-action">
              <EmojiText text={action} />
              <span className="visually-hidden">{read ? '' : `（${t('activity.unread')}）`}</span>
            </span>
          </span>
          <span className="activity-time">{time}</span>
        </span>
        <span className="activity-line">
          <span className="activity-detail">{detail && <EmojiText text={detail} />}</span>
          {!read && <span className="activity-dot" aria-hidden="true" />}
        </span>
      </span>
    </>
  )
  const className = `activity-item${read ? '' : ' is-unread'}`
  return (
    <li>
      {path ? (
        <Link to={path} className={className} data-kind={item.kind} onClick={open}>
          {content}
        </Link>
      ) : (
        <div className={className} data-kind={item.kind}>
          {content}
        </div>
      )}
    </li>
  )
}
