import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState, type DragEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, Navigate, useNavigate, useParams } from 'react-router'
import { useMe } from '../api/account'
import { useChats } from '../api/chats'
import {
  pinConversation,
  setNotifyLevel,
  upsertConversation,
  useConversationList,
  useLeaveConversation,
  usePresenceOf,
} from '../api/conversations'
import type { Conversation, NotifyLevel } from '../api/types'
import { FullPageLoading } from '../app/FullPageLoading'
import { useMobileShell } from '../app/mobile/useMobileShell'
import { useCurrentTeam } from '../teams/useCurrentTeam'
import { Avatar } from '../ui/Avatar'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import {
  ArrowLeftIcon,
  BellIcon,
  BellOffIcon,
  CheckIcon,
  DoorIcon,
  HashIcon,
  LockIcon,
  MoreIcon,
  PaperclipIcon,
  PinIcon,
  UserPlusIcon,
} from '../ui/icons'
import { SelectMenu, type SelectOption } from '../ui/SelectMenu'
import { Sheet } from '../ui/Sheet'
import { addFiles } from './attachmentDrafts'
import { rememberOpened } from './lastOpened'
import { Composer } from './Composer'
import { PeopleDialog } from './dialogs'
import { MessageList } from './MessageList'
import { conversationAvatar, conversationTitle, othersIn, partnerInactive, usePeopleMap } from './names'
import { presenceLabel } from './presence'
import { ChannelInfoDialog } from './ChannelInfoDialog'
import { GroupInfoDialog } from './GroupInfoDialog'
import { canCreateChannel } from './listRules'
import { AddToGroupDialog } from './NewChatDialog'
import { PersonCard } from './PersonCard'
import { PinnedBanner } from './PinnedBanner'
import { ActiveCallBar } from '../calls/ActiveCallBar'
import { CallButtons } from '../calls/CallButtons'

/** 一个会话：频道在 /t/{团队}/c/{会话}，私聊和小群在 /chat/c/{会话}，用同一个页面 */
export function ConversationPage() {
  const { t } = useTranslation()
  const { teamId = null, conversationId } = useParams()
  const conversations = useConversationList(teamId)
  const conversation = conversations.data?.find((c) => c.id === conversationId)
  // 老地址 /t/{团队}/c/{私聊}（收藏夹、升级前的系统通知）：这个 id 是聊天的话跳到 /chat/c/{id}
  const chats = useChats()
  const asChat = teamId !== null && !conversation && chats.data?.some((c) => c.id === conversationId)

  if (conversations.isPending || (teamId !== null && !conversation && chats.isPending)) return <FullPageLoading />
  if (asChat) return <Navigate to={`/chat/c/${conversationId}`} replace />
  if (!conversation) {
    return (
      <div className="page page-narrow page-centered">
        <h1 className="page-title">{t('chat.notFoundTitle')}</h1>
        <p className="page-lead">{t('chat.notFoundBody')}</p>
        <Link to={teamId ? `/t/${teamId}` : '/chat'} className="btn btn-quiet">
          {t('common.back')}
        </Link>
      </div>
    )
  }
  return <ConversationView key={conversation.id} conversation={conversation} />
}

function ConversationView({ conversation: c }: { conversation: Conversation }) {
  const { t } = useTranslation()
  const me = useMe().data!
  // 频道在团队页里，网页标题带团队名；聊天不属于团队
  const team = useCurrentTeam()
  const members = usePeopleMap(c.teamId)
  const title = conversationTitle(c, members, me.id, t)
  const others = othersIn(c, me.id)
  const status = usePresenceOf(c.type === 'dm' ? others[0] : undefined)
  const inactive = partnerInactive(c, members, me.id)
  // 返回到哪：聊天回「聊天」；频道在电脑上回团队首页，手机外框里回「团队」页并展开这个团队
  const mobile = useMobileShell()
  // 点标题：私聊看对方的资料，小群看群信息（改名、成员），频道看频道信息（名字、说明、公告模式）
  const [info, setInfo] = useState(false)
  const infoFor = c.type === 'dm' ? others[0] : c.id
  // 负责人（团队负责人和在团队里的公司管理员）能改频道信息；公告模式下也只有他们能发消息。
  // 角色变了会推 team.updated，团队列表重新拉，这里跟着变
  const leader = c.type === 'channel' && !!team && team.id === c.teamId && canCreateChannel(team, me.role)
  const announcementOnly = c.type === 'channel' && c.postPolicy === 'leaders' && !leader
  const home = !c.teamId ? '/chat' : mobile ? `/teams?open=${c.teamId}` : `/t/${c.teamId}`

  useEffect(() => rememberOpened(c.teamId, c.id), [c.teamId, c.id])

  // 把文件拖到会话的任何地方都能加到输入框。dragenter/leave 在子元素间也会触发，所以数一下层数
  const [dragging, setDragging] = useState(false)
  const depth = useRef(0)
  const isFileDrag = (e: DragEvent) => e.dataTransfer.types.includes('Files')
  // 公告模式下的成员没有输入框，拖进来的文件也没地方放：不接（不显示遮罩、不加文件）。
  // 但默认动作照样要拦：不拦的话浏览器（桌面版也是）会直接打开这个文件，离开聊天
  const acceptsFiles = !announcementOnly
  const drop = {
    onDragEnter: (e: DragEvent) => {
      if (!isFileDrag(e) || !acceptsFiles) return
      depth.current++
      setDragging(true)
    },
    onDragOver: (e: DragEvent) => {
      if (!isFileDrag(e)) return
      e.preventDefault()
      e.dataTransfer.dropEffect = acceptsFiles ? 'copy' : 'none'
    },
    onDragLeave: (e: DragEvent) => {
      if (!isFileDrag(e) || !acceptsFiles) return
      depth.current = Math.max(0, depth.current - 1)
      if (depth.current === 0) setDragging(false)
    },
    onDrop: (e: DragEvent) => {
      if (!isFileDrag(e)) return
      e.preventDefault()
      if (!acceptsFiles) return
      depth.current = 0
      setDragging(false)
      const problem = addFiles(c.id, e.dataTransfer.files)
      window.dispatchEvent(new CustomEvent('chat:file-notice', { detail: { conversationId: c.id, problem } }))
      window.dispatchEvent(new CustomEvent('chat:focus-composer', { detail: c.id }))
    },
  }

  const place = team?.name ?? t('chats.title')
  useEffect(() => {
    const previous = document.title
    document.title = `${c.type === 'channel' ? '#' : ''}${title} · ${place}`
    return () => {
      document.title = previous
    }
  }, [c.type, title, place])

  return (
    <div className={`convo${dragging ? ' is-dragging' : ''}`} {...drop}>
      {dragging && (
        <div className="convo-drop" aria-hidden="true">
          <PaperclipIcon width={28} height={28} />
          <span>{t('chat.dropHere')}</span>
        </div>
      )}
      <header className="convo-head">
        <Link to={home} className="icon-button icon-button-small convo-back" aria-label={t('common.back')}>
          <ArrowLeftIcon />
        </Link>
        {/* 头像只是给鼠标多一个点的地方，键盘和读屏用旁边标题上的按钮 */}
        <span
          className={`convo-head-icon${infoFor ? ' is-clickable' : ''}`}
          aria-hidden="true"
          onClick={infoFor ? () => setInfo(true) : undefined}
        >
          {c.type === 'channel' ? (
            c.isPrivate ? (
              <LockIcon />
            ) : (
              <HashIcon />
            )
          ) : (
            <Avatar name={title} seed={others[0] ?? c.id} size={28} src={conversationAvatar(c, members, me.id)} />
          )}
        </span>
        <div className="convo-head-text">
          <h1 className="convo-title name-clip" title={title}>
            {infoFor ? (
              <button type="button" className="convo-title-button" onClick={() => setInfo(true)}>
                {title}
              </button>
            ) : (
              title
            )}
          </h1>
          {/* 有说明时显示说明（太长省略，鼠标停上去看全文），没有时显示人数 */}
          <p className="convo-sub" title={c.type !== 'dm' && c.topic ? c.topic : undefined}>
            {c.type === 'dm'
              ? inactive
                ? t('chat.inactiveShort')
                : presenceLabel(status, t)
              : c.topic || t('teams.memberCount', { count: c.memberIds.length })}
          </p>
        </div>
        <ConversationActions conversation={c} title={title} home={home} canCall={!inactive} canStartMeeting={!announcementOnly} />
      </header>
      {!inactive && <ActiveCallBar conversation={c} meId={me.id} />}
      {c.type === 'dm' && infoFor && <PersonCard userId={infoFor} open={info} onClose={() => setInfo(false)} />}
      {c.type === 'group' && <GroupInfoDialog conversation={c} open={info} onClose={() => setInfo(false)} />}
      {c.type === 'channel' && <ChannelInfoDialog conversation={c} canEdit={leader} open={info} onClose={() => setInfo(false)} />}
      <PinnedBanner conversationId={c.id} members={members} />
      <MessageList conversation={c} title={title} members={members} canPost={!announcementOnly} />
      {inactive ? (
        // 和停用的人的 1 对 1 私聊：不能再发（服务器也会拒绝），聊天记录照样能看
        <p className="convo-inactive" role="status">
          {t('chat.inactive')}
        </p>
      ) : announcementOnly ? (
        // 公告模式：只有负责人能发（服务器也会拒绝），别人还能看、点表情
        <p className="convo-inactive" role="status">
          {t('chat.leadersOnlyNotice')}
        </p>
      ) : (
        <Composer
          conversation={c}
          members={members}
          placeholder={t(c.type === 'channel' ? 'chat.placeholderChannel' : 'chat.placeholderDirect', { name: title })}
        />
      )}
    </div>
  )
}

function ConversationActions({ conversation: c, title, home, canCall, canStartMeeting }: {
  conversation: Conversation
  title: string
  home: string
  /** 和停用的人的私聊不能打电话 */
  canCall: boolean
  /** 公告模式的频道里只有负责人能开会（开着的会谁都能加入） */
  canStartMeeting: boolean
}) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const client = useQueryClient()
  const leave = useLeaveConversation()
  const mobile = useMobileShell()
  const [dialog, setDialog] = useState<'add' | 'leave' | null>(null)
  const [sheet, setSheet] = useState(false)
  const canAdd = c.type === 'group' || (c.type === 'channel' && !c.isDefault)
  const canLeave = c.type === 'group' || (c.type === 'channel' && !c.isDefault)
  const [pinning, setPinning] = useState(false)
  const togglePin = async () => {
    setPinning(true)
    try {
      upsertConversation(client, await pinConversation(c.id, !c.pinned))
    } finally {
      setPinning(false)
    }
  }

  const muted = c.notifyLevel === 'none'
  const notifyOptions: SelectOption<NotifyLevel>[] =
    c.type === 'channel'
      ? [
          { value: 'all', label: t('chat.notifyChannel.all'), hint: t('chat.notifyHint') },
          { value: 'none', label: t('chat.notifyChannel.none') },
        ]
      : [
          { value: 'all', label: t('chat.notify.all'), hint: t('chat.notifyHint') },
          { value: 'mentions', label: t('chat.notify.mentions') },
          { value: 'none', label: t('chat.notify.none') },
        ]
  // 频道里 mentions 和 all 效果一样（都只在 @ 时提醒），菜单里只给两项
  const notifyValue: NotifyLevel = c.type === 'channel' && c.notifyLevel === 'mentions' ? 'all' : c.notifyLevel
  const changeNotify = (level: NotifyLevel) =>
    void setNotifyLevel(c.id, level)
      .then((updated) => upsertConversation(client, updated))
      .catch(() => undefined)

  return (
    <div className="convo-actions">
      {canCall && <CallButtons conversation={c} canStart={canStartMeeting} compact={mobile} />}
      {mobile ? (
        // 手机头部地方小：通知、置顶、加人、离开都收进一个 ⋯，从底部升起
        <>
          <button
            type="button"
            className="icon-button"
            title={t('chat.moreOptions')}
            aria-label={t('chat.moreOptions')}
            aria-haspopup="dialog"
            onClick={() => setSheet(true)}
          >
            <MoreIcon />
          </button>
          <Sheet open={sheet} onClose={() => setSheet(false)} side="bottom" label={t('chat.moreOptions')}>
            <p className="sheet-title name-clip">{title}</p>
            <div className="me-list" role="group" aria-label={t('chat.notifications')}>
              {notifyOptions.map((o) => (
                <button
                  key={o.value}
                  type="button"
                  className="me-row"
                  aria-pressed={o.value === notifyValue}
                  onClick={() => {
                    setSheet(false)
                    if (o.value !== notifyValue) changeNotify(o.value)
                  }}
                >
                  {o.value === 'none' ? <BellOffIcon /> : <BellIcon />}
                  {o.label}
                  {o.value === notifyValue && <CheckIcon className="more-check" />}
                </button>
              ))}
            </div>
            <div className="me-list">
              <button
                type="button"
                className="me-row"
                disabled={pinning}
                onClick={() => {
                  setSheet(false)
                  void togglePin().catch(() => undefined)
                }}
              >
                <PinIcon />
                {c.pinned ? t('chat.unpin') : t('chat.pin')}
              </button>
              {canAdd && (
                <button
                  type="button"
                  className="me-row"
                  onClick={() => {
                    setSheet(false)
                    setDialog('add')
                  }}
                >
                  <UserPlusIcon />
                  {t('chat.addPeople')}
                </button>
              )}
              {canLeave && (
                <button
                  type="button"
                  className="me-row me-row-danger"
                  onClick={() => {
                    setSheet(false)
                    setDialog('leave')
                  }}
                >
                  <DoorIcon />
                  {t('chat.leave')}
                </button>
              )}
            </div>
          </Sheet>
        </>
      ) : (
        <>
        <SelectMenu
          value={notifyValue}
          options={notifyOptions}
          onChange={changeNotify}
          label={t('chat.notifications')}
          title={muted ? t('chat.muted') : t('chat.notifications')}
          className={`icon-button${muted ? ' is-on' : ''}`}
          trigger={muted ? <BellOffIcon /> : <BellIcon />}
        />
        <button
          type="button"
          className={`icon-button${c.pinned ? ' is-on' : ''}`}
          title={c.pinned ? t('chat.unpin') : t('chat.pin')}
          aria-label={c.pinned ? t('chat.unpin') : t('chat.pin')}
          aria-pressed={c.pinned}
          disabled={pinning}
          onClick={() => void togglePin().catch(() => undefined)}
        >
          <PinIcon />
        </button>
        {canAdd && (
          <button
            type="button"
            className="icon-button"
            title={t('chat.addPeople')}
            aria-label={t('chat.addPeople')}
            onClick={() => setDialog('add')}
          >
            <UserPlusIcon />
          </button>
        )}
        {canLeave && (
          <button
            type="button"
            className="icon-button"
            title={t('chat.leave')}
            aria-label={t('chat.leave')}
            onClick={() => setDialog('leave')}
          >
            <DoorIcon />
          </button>
        )}
        </>
      )}
      {/* 频道从团队成员里选人，小群从全公司的同事里选 */}
      {c.teamId ? (
        <PeopleDialog teamId={c.teamId} conversation={c} open={dialog === 'add'} onClose={() => setDialog(null)} />
      ) : (
        <AddToGroupDialog conversation={c} open={dialog === 'add'} onClose={() => setDialog(null)} />
      )}
      <Dialog
        open={dialog === 'leave'}
        title={t('chat.leaveTitle', { name: title })}
        onClose={() => setDialog(null)}
        actions={
          <>
            <Button variant="quiet" onClick={() => setDialog(null)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="danger"
              busy={leave.isPending}
              onClick={() =>
                leave.mutate(c.id, {
                  onSuccess: () => {
                    setDialog(null)
                    if (c.teamId) void client.invalidateQueries({ queryKey: ['teams', c.teamId, 'channels'] })
                    navigate(home, { replace: true })
                  },
                })
              }
            >
              {t('chat.leaveConfirm')}
            </Button>
          </>
        }
      >
        <p className="dialog-text">{c.isPrivate || c.type === 'group' ? t('chat.leavePrivateBody') : t('chat.leaveBody')}</p>
        <ErrorNotice error={leave.error} />
      </Dialog>
    </div>
  )
}
