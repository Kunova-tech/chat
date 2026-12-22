import { useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { markActivityRead, readLocally, activityKey, type ActivityItem, type ActivityKind } from '../api/activity'
import { Emoji, EmojiText } from '../chat/EmojiImg'
import { Avatar } from '../ui/Avatar'
import { send } from '../chat/sync'
import { AtIcon, CalendarIcon, CommentIcon, FolderIcon, ReplyIcon, SendIcon, UsersIcon } from '../ui/icons'
import { formatDateTime, formatListTime, formatDate, teamInitials } from '../lib/format'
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
  )
  const time = formatListTime(item.createdAt, i18n.language, t('chat.yesterday'))
  const path = activityPath(item, mobile)
  const person = item.actor?.displayName ?? item.team?.name ?? '?'
  // 有人 @我、回复我：不用点进会话，就在这一条下面直接回一句（引用那条消息）。
  // 只在电脑上有：手机上按钮一直显示、就在手指点的地方，一碰就弹键盘，点哪里都是打开会话
  const canReply = !mobile && (item.kind === 'mention' || item.kind === 'reply') && !!item.conversation && !!item.message && !item.message.deleted
  const [replying, setReplying] = useState(false)
  const [text, setText] = useState('')
  const [sent, setSent] = useState(false)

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
        {item.actor ? (
          <Avatar name={person} seed={item.actor.id} size={mobile ? 40 : 32} src={item.actor.avatarUrl} />
        ) : (
          <Avatar name={person} text={teamInitials(person)} seed={item.team?.id} size={mobile ? 40 : 32} />
        )}
        <KindMark kind={item.kind} emoji={item.emoji} />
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
  const submit = (e: FormEvent) => {
    e.preventDefault()
    const body = text.trim()
    if (!body || !item.conversation || !item.message) return
    send(item.conversation.id, { body, replyToId: item.message.id })
    open()
    setText('')
    setReplying(false)
    setSent(true)
  }
  return (
    <li className="activity-entry">
      {path ? (
        <Link to={path} className={className} data-kind={item.kind} onClick={open}>
          {content}
        </Link>
      ) : (
        <div className={className} data-kind={item.kind}>
          {content}
        </div>
      )}
      {canReply && !replying && (
        <button
          type="button"
          className="activity-reply-button"
          aria-label={t('activity.quickReply', { name: who })}
          title={t('activity.quickReplyShort')}
          onClick={() => {
            setReplying(true)
            setSent(false)
          }}
        >
          <ReplyIcon width={16} height={16} />
        </button>
      )}
      {replying && (
        <form className="activity-reply" onSubmit={submit}>
          <input
            // oxlint-disable-next-line jsx-a11y/no-autofocus -- 点了「回复」就是要打字
            autoFocus
            value={text}
            maxLength={4000}
            placeholder={t('activity.replyPlaceholder', { name: who })}
            aria-label={t('activity.quickReply', { name: who })}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setReplying(false)
            }}
          />
          <button type="submit" className="icon-button icon-button-small" aria-label={t('chat.send')} disabled={!text.trim()}>
            <SendIcon />
          </button>
        </form>
      )}
      {sent && (
        <p className="activity-replied" role="status">
          {t('activity.replied')}
        </p>
      )}
    </li>
  )
}
