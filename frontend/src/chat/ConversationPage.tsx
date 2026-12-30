import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type MouseEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, Navigate, useLocation, useMatch, useNavigate, useParams, useSearchParams } from 'react-router'
import { topicBackOf } from './topicBack'
import { useMe } from '../api/account'
import { groupRoles, nextOwnerOf, useChats } from '../api/chats'
import {
  pinConversation,
  setNotifyLevel,
  upsertConversation,
  useConversationList,
  useLeaveConversation,
  usePresenceOf,
  usePinnedMessages,
} from '../api/conversations'
import type { Conversation, NotifyLevel } from '../api/types'
import { DetailsPanel } from './DetailsPanel'
import { FilePane } from './FilePane'
import { FileOpener, type FileOpening, type OpenedFile } from './openFile'
import { ConvoTabBar, ConvoTabPanel } from './ConvoTabs'
import { ConversationProfile } from './ConversationProfile'
import { tabOf, type ConvoTab } from './convoTab'
import { setDetailsOpen, useDetailsOpen } from './detailsPanelState'
import { FullPageLoading } from '../app/FullPageLoading'
import { useMobileShell } from '../app/mobile/useMobileShell'
import { useCurrentTeam } from '../teams/useCurrentTeam'
import { ConversationAvatar } from './ConversationAvatar'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import {
  ArrowLeftIcon,
  BellIcon,
  BellOffIcon,
  CheckIcon,
  CloseIcon,
  DoorIcon,
  FileIcon,
  MoreIcon,
  PanelIcon,
  PaperclipIcon,
  PinIcon,
  PlusIcon,
  TopicsIcon,
  TrashIcon,
  UserPlusIcon,
  UsersIcon,
} from '../ui/icons'
import { Sheet } from '../ui/Sheet'
import { ConvoMenu, type ConvoMenuItem } from './ConvoMenu'
import { addFiles, isPhotoDraft, isVideoDraft, useAttachmentDrafts } from './attachmentDrafts'
import { useSendPreviewRequest } from './mediaSource'
import { droppedAttachment, isAttachmentDrag } from './dragAttachment'
import { rememberOpened } from './lastOpened'
import { Composer } from './Composer'
import { TypingLine } from './TypingLine'
import { MarqueeName } from './MarqueeName'
import { MessageList } from './MessageList'
import { SelectionBar } from './SelectionBar'
import { useMessageSelection } from './messageSelection'
import { MOBILE, useMediaQuery } from './useMediaQuery'
import { conversationTitle, othersIn, partnerInactive, usePeopleMap } from './names'
import { useStatusOf } from './presence'
import { usePresenceText } from './usePresenceText'
import { DissolveGroupDialog } from './GroupInfoPage'
import { GroupPeopleButton } from './GroupPeopleButton'
import {
  announcementBlocks, canManageChannel, canManageTopic, canOpenSubtopic, canOpenTopic, canOpenWorkgroup, isSubtopic, topicsOf, unreadWithSubs,
} from './listRules'
import { topicWords, useTopicActions } from './topicHooks'
import { ChannelIcon } from './ChannelIcon'
import { TopicDialog } from './topics'
import { WorkgroupMembersDialog } from './workgroups'
import { DeleteChannelDialog } from './DeleteChannelDialog'
import { ClearHistoryDialog } from './ClearHistoryDialog'
import { AddToGroupDialog } from './NewChatDialog'
import { PersonCard } from './PersonCard'
import { PinnedBanner } from './PinnedBanner'
import { useWallpaper, useWallpaperPhoto, wallpaperClass, wallpaperStyle } from '../lib/wallpaper'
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
  // 在旁边打开的文件（ADR-0038）：离开这个会话就关了。电脑上左边的会话列表收起来（styles/chat.css 的 .file-pane）
  const [opened, setOpened] = useState<OpenedFile | null>(null)
  const [wide, setWide] = useState(false)
  const openFile = useCallback<FileOpening['open']>((file, source, place, edit) =>
    setOpened((old) => ({ file, source, place, edit, at: (old?.at ?? 0) + 1 })), [])
  const openId = opened?.file.id ?? null
  const opener = useMemo(() => ({ openId, open: openFile }), [openId, openFile])
  // 放不下两栏：文件盖住聊天
  const alone = useMediaQuery('(max-width: 980px)')
  // 频道在团队页里，网页标题带团队名；聊天不属于团队
  const team = useCurrentTeam()
  const members = usePeopleMap(c.teamId)
  const title = conversationTitle(c, members, me.id, t)
  const others = othersIn(c, me.id)
  const status = usePresenceOf(c.type === 'dm' ? others[0] : undefined)
  const inactive = partnerInactive(c, members, me.id)
  const statusText = usePresenceText(others[0], status, c.type === 'dm' && !inactive)
  // 返回到哪：聊天回「聊天」；频道在电脑上回团队首页，手机外框里回「团队」页并展开这个团队
  const mobile = useMobileShell()
  const wallpaper = useWallpaper()
  const wallpaperPhoto = useWallpaperPhoto()
  // 点标题：私聊看对方的资料卡，小群去群信息页（改名、成员，整页 /chat/c/:id/info），
  // 频道去管理频道页（设置、成员，整页 /t/:teamId/c/:id/info），话题打开改话题的弹窗
  const [info, setInfo] = useState(false)
  const navigate = useNavigate()
  const openChannelPage = () => navigate(`/t/${c.teamId}/c/${c.id}/info`)
  const openInfo = () =>
    c.parentId
      ? setEditTopic(true)
      : c.type === 'channel'
        ? openChannelPage()
        : c.type === 'group'
          ? navigate(`/chat/c/${c.id}/info`)
          : setInfo(true)
  // 能管这个频道（改名字说明、删除，私密频道还能加人移人）：负责人，私密频道的建立人也行
  // 频道下面的话题：所属频道在同一份列表里。只在工作组里、不在频道里的人没有频道（parent 是 undefined）
  const siblings = useConversationList(c.teamId).data
  const parent = c.parentId ? siblings?.find((x) => x.id === c.parentId) : undefined
  const isTopic = !!c.parentId
  // 子话题：parent 是上一级的话题、工作组，root 是最上面的频道
  const isSub = isSubtopic(c)
  const root = isSub ? siblings?.find((x) => x.id === c.channelId) : parent
  const manage = isTopic ? canManageTopic(c, parent, team, me, root) : canManageChannel(c, team, me)
  // 公告模式只管频道本身（负责人和频道主能发，话题和工作组不跟）；关闭了的话题只有开它的人和能管频道的人能说话
  // 上一级的话题、工作组关闭了，里面的子话题也只有能管上一级的人能说话
  const parentClosed = isSub && !!parent?.closed && !canManageTopic(parent, root, team, me)
  const closedForMe = parentClosed || (isTopic && !!c.closed && !manage)
  const announcementOnly = announcementBlocks(c, team, me) || closedForMe
  const [editTopic, setEditTopic] = useState(false)
  // 从动态点开的（地址以 /activity 开头）：返回回到动态
  const fromActivity = useMatch('/activity/*') !== null
  // 话题返回点开它的那一页（比如手机「团队」页），没记下就回所属频道
  const location = useLocation()
  // 不在频道里的人（只被拉进工作组）回不了频道，就回团队
  const channelPath = c.parentId && (parent || !siblings) ? `/t/${c.teamId}/c/${c.parentId}` : null
  const topicBack = c.parentId ? (topicBackOf(location.state) ?? channelPath) : null
  const home = fromActivity
    ? '/activity'
    : topicBack
      ? topicBack
      : !c.teamId
        ? '/chat'
        : mobile
          ? `/teams?open=${c.teamId}`
          : `/t/${c.teamId}`
  // 点标题能打开什么：私聊对方的资料，小群群信息，频道「管理频道」；话题只有能管它的人能点（改名、图标）
  const infoFor = c.type === 'dm' ? others[0] : c.type === 'self' || (isTopic && !manage) ? undefined : c.id
  // 电脑上从「动态」点开（草图）：头部多一个「打开会话」（通话、⋯ 这些按钮照旧在），那条消息一直标着。
  // 输入框不自动引用那条（多半只是接着聊），要引用自己点「回复」
  const activityView = fromActivity && !mobile
  const realPath = c.teamId ? `/t/${c.teamId}/c/${c.id}` : `/chat/c/${c.id}`
  // 右边的详情面板（电脑上）：开着还是收着存在这台设备上
  const detailsOpen = useDetailsOpen() && !mobile && !activityView
  // 头部的分页（消息 / 文件 / 置顶 / 日程），记在 ?tab= 里
  const [params, setParams] = useSearchParams()
  const tab = activityView ? 'messages' : tabOf(params.get('tab'))
  // 换成分页的内容（不是消息列表）：电脑上「文件 / 置顶 / 日程」（手机上的在资料页里；旧地址 ?tab=files 还能整页看文件）。
  // 置顶页手机上也有：从聊天顶部置顶横幅右边的按钮进来（像 Telegram），整屏、头部是「×  N 条置顶消息」
  const showPanel = tab !== 'messages' && (!mobile || tab === 'files' || tab === 'pins')
  const mobilePins = mobile && tab === 'pins'
  const pinCount = usePinnedMessages(c.id, true).length
  // 手机上点 ⋯ 打开整页的资料（像 Telegram：通知、成员、话题，媒体 / 文件 / 链接），地址 ?tab=profile。
  // 频道、话题、小群、私聊、「我的笔记」都一样；原来频道头部下面那排「聊天 / 文件 / 置顶」也收进这一页
  const canProfile = mobile && !activityView
  const profileOpen = canProfile && params.get('tab') === 'profile'
  // 动态点开的是哪条（?m= 跳过去以后会从地址里去掉，这里记住）
  const linked = params.get('m')
  const [activityTarget, setActivityTarget] = useState<string | null>(linked)
  if (linked && linked !== activityTarget) setActivityTarget(linked)
  const setTab = (next: ConvoTab | 'profile') =>
    setParams((p) => {
      const copy = new URLSearchParams(p)
      if (next === 'messages') copy.delete('tab')
      else copy.set('tab', next)
      return copy
    }, { state: location.state })
  // 「5 人 · 3 人在线」：群和频道里此刻在线的人（自己也算；忙碌、请勿打扰的人也在用，算在线）
  const statusOf = useStatusOf()
  const onlineCount = c.memberIds.filter((id) => ['online', 'busy', 'dnd'].includes(statusOf(id))).length
  // 话题的成员就是频道的成员：详情面板里的「添加」「全部成员」去所属频道的管理页。
  // 工作组（和里面的子话题）的人是单独选的：打开工作组成员的弹窗
  const [membersOpen, setMembersOpen] = useState(false)
  const group = c.workgroup ? c : c.parentWorkgroup ? parent : undefined
  const groupChannel = c.workgroup ? parent : root
  const manageGroup = !!group && canManageTopic(group, groupChannel, team, me)
  const infoPath = c.workgroup || c.parentWorkgroup
    ? null
    : c.parentId
    ? `/t/${c.teamId}/c/${c.channelId ?? c.parentId}/info`
    : c.type === 'channel' ? `/t/${c.teamId}/c/${c.id}/info` : c.type === 'group' ? `/chat/c/${c.id}/info` : null

  useEffect(() => rememberOpened(c.teamId, c.id), [c.teamId, c.id])

  // 把文件拖到会话的任何地方都能加到输入框。dragenter/leave 在子元素间也会触发，所以数一下层数
  const [dragging, setDragging] = useState(false)
  const depth = useRef(0)
  // 从消息里拖出来的图片、视频也算（放下时换成原文件，见 dragAttachment）
  const isFileDrag = (e: DragEvent) => e.dataTransfer.types.includes('Files') || isAttachmentDrag(e.dataTransfer.types)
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
      const add = (files: Iterable<File>) => {
        const before = new Set((useAttachmentDrafts.getState().byConversation[c.id] ?? []).map((d) => d.key))
        const problem = addFiles(c.id, files)
        window.dispatchEvent(new CustomEvent('chat:file-notice', { detail: { conversationId: c.id, problem } }))
        // 拖进来的有照片、视频：打开发图预览（像 WhatsApp），在那里写说明再发
        const shown = (useAttachmentDrafts.getState().byConversation[c.id] ?? []).find((d) => !before.has(d.key) && (isPhotoDraft(d) || isVideoDraft(d)))
        if (shown) useSendPreviewRequest.getState().request(c.id, shown.key)
        window.dispatchEvent(new CustomEvent('chat:focus-composer', { detail: c.id }))
      }
      // 消息里拖出来的：浏览器给的 files 是屏幕上那张封面、缩略图，不用它，下载原文件
      if (isAttachmentDrag(e.dataTransfer.types)) {
        droppedAttachment(e.dataTransfer).then(
          (file) => file && add([file]),
          () => window.dispatchEvent(new CustomEvent('chat:file-notice', { detail: { conversationId: c.id, problem: 'drag_failed' } })),
        )
        return
      }
      add(e.dataTransfer.files)
    },
  }

  // 名字下面那一行（头部没有说明时、资料页上）：笔记、对方在不在线、人数和在线；话题写所属频道
  const headSub = c.type === 'self'
    ? t('chats.notesSub')
    : c.type === 'dm'
      ? inactive ? t('chat.inactiveShort') : statusText
      : isTopic
        ? `# ${isSub ? `${c.channelName ?? ''} › ${c.parentName ?? ''}` : `${c.parentName ?? ''}${t(c.workgroup ? 'workgroups.crumbSuffix' : 'topics.crumbSuffix')}`} · ${t('chat.onlineCount', { total: c.memberIds.length, online: onlineCount })}`
        : `${c.type === 'channel' && team ? `${team.name} · ` : ''}${t('chat.onlineCount', { total: c.memberIds.length, online: onlineCount })}`

  const place = team?.name ?? t('chats.title')
  // 手机顶栏窄，长名字像跑马灯一样滑；电脑上还是省略号
  const headName = (isTopic ? c.name : title) ?? ''
  const headTitle = mobile ? <MarqueeName text={headName} /> : headName
  useEffect(() => {
    const previous = document.title
    document.title = `${c.type === 'channel' ? '#' : ''}${title} · ${place}`
    return () => {
      document.title = previous
    }
  }, [c.type, title, place])

  const covered = opened !== null && (mobile || alone || wide)

  if (profileOpen) {
    return (
      <>
      <ConversationProfile
        conversation={c}
        members={members}
        title={title}
        sub={headSub}
        back={realPath}
        backState={location.state}
        onMembers={c.type === 'channel' && !c.parentId ? openChannelPage : c.type === 'group' ? openInfo : undefined}
        onPerson={c.type === 'dm' && infoFor ? () => setInfo(true) : undefined}
        actions={
          <ConversationActions
            conversation={c}
            title={title}
            home={home}
            canCall={false}
            canStartMeeting={false}
            canManage={manage}
            onManage={openChannelPage}
            onFiles={() => setTab('files')}
            inProfile
          />
        }
      />
      {c.type === 'dm' && infoFor && <PersonCard userId={infoFor} open={info} onClose={() => setInfo(false)} />}
      </>
    )
  }

  return (
    <FileOpener value={opener}>
    <div inert={covered && !mobile} className={`convo${showPanel ? '' : wallpaperClass(wallpaper)}${dragging ? ' is-dragging' : ''}`} style={wallpaperStyle(wallpaper, wallpaperPhoto)} {...drop}>
      {dragging && (
        <div className="convo-drop" aria-hidden="true">
          <PaperclipIcon width={28} height={28} />
          <span>{t('chat.dropHere')}</span>
        </div>
      )}
      {mobilePins ? (
        // 手机上的置顶页（像 Telegram）：左边 × 回到聊天，中间「N 条置顶消息」
        <header className="convo-head pins-head">
          <Link to={realPath} state={location.state} replace className="icon-button icon-button-small" data-app-back aria-label={t('common.close')}>
            <CloseIcon />
          </Link>
          <h1 className="pins-head-title">{t('chat.pinnedTitle', { count: pinCount })}</h1>
        </header>
      ) : (
      <header className="convo-head">
        {/* 手机上开着「媒体、文件和链接」时，返回回到这个会话的消息 */}
        <Link to={mobile && showPanel ? realPath : home} state={mobile && showPanel ? location.state : undefined} className="icon-button icon-button-small convo-back" data-app-back aria-label={t('common.back')}>
          <ArrowLeftIcon />
        </Link>
        {/* 头像只是给鼠标多一个点的地方，键盘和读屏用旁边标题上的按钮 */}
        <span
          className={`convo-head-icon${infoFor ? ' is-clickable' : ''}`}
          aria-hidden="true"
          onClick={infoFor ? openInfo : undefined}
        >
          {c.type === 'channel' ? (
            <ChannelIcon conversation={c} />
          ) : (
            <ConversationAvatar conversation={c} members={members} meId={me.id} title={title} size={28} />
          )}
        </span>
        <div className="convo-head-text">
          <h1 className="convo-title name-clip" title={headName}>
            {infoFor ? (
              <button type="button" className="convo-title-button" onClick={openInfo}>
                {headTitle}
              </button>
            ) : (
              headTitle
            )}
            {isTopic && c.closed && <span className="topic-closed-tag">{t('topics.closed')}</span>}
          </h1>
          {/* 有说明时显示说明（太长省略，鼠标停上去看全文），没有时显示人数；话题只写自己的名字，
              不写所属频道和人数（用户 2026-12-28 定的：那一行点了会跳去频道，容易误点） */}
          {!isTopic && <p className="convo-sub" title={c.type !== 'dm' && c.topic ? c.topic : undefined}>
            {c.type !== 'self' && c.type !== 'dm' && c.topic ? c.topic : headSub}
          </p>}
        </div>
        {!mobile && !activityView && <ConvoTabBar conversation={c} tab={tab} onChange={setTab} />}
        {activityView && (
          <Link to={realPath} className="btn btn-primary btn-small convo-open-full">
            {t('activity.openConversation')}
          </Link>
        )}
        <ConversationActions
          conversation={c}
          title={title}
          home={home}
          canCall={!inactive && c.type !== 'self'}
          canStartMeeting={!announcementOnly}
          canManage={manage}
          onManage={openChannelPage}
          onFiles={() => setTab('files')}
          onProfile={canProfile ? () => setTab('profile') : undefined}
        />
        {!mobile && !activityView && !opened && (
          <button
            type="button"
            className={`icon-button convo-details-toggle${detailsOpen ? ' is-on' : ''}`}
            aria-pressed={detailsOpen}
            aria-label={t('details.toggle')}
            title={t('details.toggle')}
            onClick={() => setDetailsOpen(!detailsOpen)}
          >
            <PanelIcon />
          </button>
        )}
      </header>
      )}
      {!inactive && <ActiveCallBar conversation={c} meId={me.id} />}
      {c.type === 'dm' && infoFor && <PersonCard userId={infoFor} open={info} onClose={() => setInfo(false)} />}
      {isTopic && parent && <TopicDialog channel={parent} topic={c} open={editTopic} onClose={() => setEditTopic(false)} />}
      {showPanel ? (
        <ConvoTabPanel conversation={c} tab={tab} members={members} canPin={!announcementOnly} />
      ) : (
        <>
          {/* key：换了会话从最新的置顶重新开始 */}
          <PinnedBanner
            key={`pins-${c.id}`}
            conversationId={c.id}
            members={members}
            onOpenAll={activityView ? undefined : () => setTab('pins')}
          />
          {/* key：换了会话重新开始（滚到最新、重新算「新消息」分隔线），不带上一个会话滚到哪里 */}
          <MessageList
            key={`list-${c.id}`}
            conversation={c}
            title={title}
            members={members}
            canPost={!announcementOnly}
            covered={covered}
            highlightId={activityView ? (activityTarget ?? undefined) : undefined}
          />
        </>
      )}
      {!showPanel && !inactive && <TypingLine conversationId={c.id} members={members} />}
      {/* 电脑上多选消息时：输入框的位置换成「已选 n 条 · 转发」（手机上的在 MessageList 里，贴在屏幕底部） */}
      {!showPanel && <DesktopSelectionBar conversationId={c.id} />}
      <HideWhileSelecting conversationId={c.id}>
      {showPanel ? null : inactive ? (
        // 和停用的人的 1 对 1 私聊：不能再发（服务器也会拒绝），聊天记录照样能看
        <p className="convo-inactive" role="status">
          {t('chat.inactive')}
        </p>
      ) : announcementOnly ? (
        // 公告模式：只有负责人能发（服务器也会拒绝），别人还能看、点表情
        <p className="convo-inactive" role="status">
          {parentClosed ? t('subtopics.parentClosedNotice', { name: parent?.name ?? '' }) : closedForMe ? t(`${topicWords(c)}.closedNotice`) : t('chat.leadersOnlyNotice')}
        </p>
      ) : (
        <Composer
          conversation={c}
          members={members}
          placeholder={
            c.type === 'self'
              ? t('chats.notesPlaceholder')
              : t(c.type === 'channel' ? 'chat.placeholderChannel' : 'chat.placeholderDirect', { name: title })
          }
        />
      )}
      </HideWhileSelecting>
    </div>
    {detailsOpen && !opened && (
      <DetailsPanel
        conversation={c}
        title={title}
        members={members}
        infoPath={infoPath}
        onGroupMembers={group ? () => setMembersOpen(true) : undefined}
        canAddToGroup={manageGroup}
      />
    )}
    {group && (
      <WorkgroupMembersDialog
        workgroup={group}
        channel={groupChannel}
        canManage={manageGroup}
        open={membersOpen}
        onClose={() => setMembersOpen(false)}
      />
    )}
    {opened && (
      // 新建的一上来就是编辑器：不接着用上一个文件的那一块
      <FilePane key={opened.edit ? opened.at : 'pane'} conversationId={c.id} opened={opened} members={members} phone={mobile} wide={wide} alone={alone}
        canQuote={!inactive && !announcementOnly} onWide={setWide} onClose={() => {
          setOpened(null)
          setWide(false)
        }} />
    )}
    </FileOpener>
  )
}

/** 电脑上的多选条（手机宽度不画，那边的在 MessageList 里） */
function DesktopSelectionBar({ conversationId }: { conversationId: string }) {
  const phone = useMediaQuery(MOBILE)
  return phone ? null : <SelectionBar inline conversationId={conversationId} />
}

/** 电脑上多选时把输入框藏起来（不卸掉，打了一半的字还在），多选条在它的位置 */
function HideWhileSelecting({ conversationId, children }: { conversationId: string; children: ReactNode }) {
  const phone = useMediaQuery(MOBILE)
  const selecting = useMessageSelection((s) => s.conversationId === conversationId)
  return (
    <div className="composer-slot" hidden={selecting && !phone}>
      {children}
    </div>
  )
}

function ConversationActions({ conversation: c, title, home, canCall, canStartMeeting, canManage, onManage, onFiles, onProfile, inProfile = false }: {
  conversation: Conversation
  title: string
  home: string
  /** 和停用的人的私聊不能打电话 */
  canCall: boolean
  /** 公告模式的频道里只有负责人能开会（开着的会谁都能加入） */
  canStartMeeting: boolean
  /** 能管这个频道（改名字说明、删除、加人移人） */
  canManage: boolean
  /** 打开管理频道页 */
  onManage: () => void
  /** 打开「媒体、文件和链接」（手机上从菜单进；电脑上头部有「文件」分页） */
  onFiles: () => void
  /** 手机上：⋯ 打开整页的资料，不弹底部菜单 */
  onProfile?: () => void
  /** 画在资料页右上角：只有 ⋯（通知、成员、文件在资料页上，菜单里只剩置顶、加人、新话题、清空、离开、删除这些） */
  inProfile?: boolean
}) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const client = useQueryClient()
  const mobile = useMobileShell()
  const [dialog, setDialog] = useState<'add' | 'leave' | 'delete' | 'dissolve' | 'clear' | 'remove' | null>(null)
  const meId = useMe().data?.id ?? ''
  const people = usePeopleMap(c.teamId)
  const roles = groupRoles(c, meId)
  // 群主退群：群主会转给谁（退群确认框里说一声）
  const heir = c.type === 'group' && roles.isOwner ? nextOwnerOf(c, meId) : null
  const leave = useLeaveConversation(() => {
    setDialog(null)
    navigate(home, { replace: true })
  })
  const [sheet, setSheet] = useState(false)
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null)
  const moreButton = useRef<HTMLButtonElement>(null)
  // 话题（频道的分支）：成员跟着频道，没有退出、成员、删除频道，只有话题自己的编辑、关闭、删除
  const isTopic = !!c.parentId
  const channel = c.type === 'channel' && !isTopic
  // 频道里加人、移人、改名字都在「管理频道」里；默认频道退不了
  const canLeave = c.type === 'group' || (channel && c.isPrivate)
  const canDelete = channel && canManage && !c.isDefault
  const team = useCurrentTeam()
  const me = useMe().data
  const siblings = useConversationList(c.teamId).data ?? []
  const parent = isTopic ? siblings.find((x) => x.id === c.parentId) : undefined
  const topicActions = useTopicActions(isTopic ? c : undefined, parent, canManage)
  // 频道下面的话题；话题、工作组下面的子话题
  const topics = c.type === 'channel' && !isSubtopic(c) ? topicsOf(siblings, c.id) : []
  const topicList = isTopic ? 'subtopics' : 'topics'
  // 话题里还没看的消息加起来：话题按钮角上的未读数
  const topicsUnread = topics.reduce((sum, x) => sum + unreadWithSubs(siblings, x), 0)
  const canOpen = channel ? canOpenTopic(c, team, me ?? undefined) : canOpenSubtopic(c, parent, team, me ?? undefined)
  const canOpenGroup = channel && canOpenWorkgroup(c, team, me ?? undefined)
  const [newTopic, setNewTopic] = useState(false)
  const [newWorkgroup, setNewWorkgroup] = useState(false)
  const workgroupItem: ConvoMenuItem[] = canOpenGroup
    ? [{ key: 'new-workgroup', label: t('workgroups.new'), icon: <UsersIcon />, onSelect: () => setNewWorkgroup(true) }]
    : []
  const [topicsAt, setTopicsAt] = useState<{ x: number; y: number } | null>(null)
  const topicsButton = useRef<HTMLButtonElement>(null)
  const [pinning, setPinning] = useState(false)
  const togglePin = async () => {
    setPinning(true)
    try {
      upsertConversation(client, await pinConversation(c.id, !c.pinned))
    } finally {
      setPinning(false)
    }
  }

  // 通知选项：频道、话题和聊天一样三项（所有消息 / 只有 @我 的 / 不提醒）
  // 「我的笔记」里都是自己发的，本来就不提醒：不给通知选项
  const notifyOptions: { value: NotifyLevel; label: string }[] =
    c.type === 'self'
      ? []
      : [
          { value: 'all', label: t('chat.notify.all') },
          { value: 'mentions', label: t('chat.notify.mentions') },
          { value: 'none', label: t('chat.notify.none') },
        ]
  const notifyValue: NotifyLevel = c.notifyLevel
  const changeNotify = (level: NotifyLevel) =>
    void setNotifyLevel(c.id, level)
      .then((updated) => upsertConversation(client, updated))
      .catch(() => undefined)

  // 电脑和手机是同一份菜单项：手机放进底部的 Sheet，电脑放进 ⋯ 下面的下拉菜单
  const notifyItems: ConvoMenuItem[] = notifyOptions.map((o) => ({
    key: `notify-${o.value}`,
    label: o.label,
    icon: o.value === 'none' ? <BellOffIcon /> : <BellIcon />,
    checked: o.value === notifyValue,
    onSelect: () => {
      if (o.value !== notifyValue) changeNotify(o.value)
    },
  }))
  const otherItems: ConvoMenuItem[] = [
    ...(mobile ? [{ key: 'files', label: t('shared.menu'), icon: <FileIcon />, separated: true, onSelect: onFiles }] : []),
    ...(canOpen ? [{ key: 'new-topic', label: t(`${topicList}.new`), icon: <PlusIcon />, separated: true, onSelect: () => setNewTopic(true) }] : []),
    ...workgroupItem,
    // 话题也能置顶：置顶了就出现在团队栏最上面的「置顶」里（没置顶的话题还是挂在频道下面）
    {
      key: 'pin',
      label: c.pinned ? t('chat.unpin') : t('chat.pin'),
      icon: <PinIcon />,
      disabled: pinning,
      // 和上面的通知选项隔开；「我的笔记」没有通知选项，它就是第一项，不画线
      separated: notifyOptions.length > 0,
      onSelect: () => void togglePin().catch(() => undefined),
    },
    // 频道成员、修改频道、添加成员合成一项：能管的人叫「管理频道」，别人叫「频道成员」
    ...(channel
      ? [{
          key: 'manage',
          label: t(canManage ? 'chat.manageChannel' : 'chat.channelMembers'),
          icon: <UsersIcon />,
          onSelect: onManage,
        }]
      : []),
    ...(c.type === 'group' && roles.canEdit ? [{ key: 'add', label: t('chat.addPeople'), icon: <UserPlusIcon />, onSelect: () => setDialog('add') }] : []),
    // 清空聊天记录、删除聊天（只对自己）：只有私聊和小群，频道和频道里的话题是团队共用的地方不给（服务器也不让）
    ...(c.type !== 'channel'
      ? [
          { key: 'clear', label: t('chat.clearHistory'), icon: <TrashIcon />, danger: true, onSelect: () => setDialog('clear') },
          { key: 'remove', label: t('chat.removeChat'), icon: <TrashIcon />, danger: true, onSelect: () => setDialog('remove') },
        ]
      : []),
    ...(canLeave
      ? [{ key: 'leave', label: t('chat.leave'), icon: <DoorIcon />, danger: true, onSelect: () => setDialog('leave') }]
      : []),
    ...(canDelete
      ? [{ key: 'delete', label: t('chat.deleteChannel'), icon: <TrashIcon />, danger: true, onSelect: () => setDialog('delete') }]
      : []),
    ...topicActions.items,
    ...(c.type === 'group' && roles.isOwner
      ? [{ key: 'dissolve', label: t('chat.groupDissolve'), icon: <TrashIcon />, danger: true, onSelect: () => setDialog('dissolve') }]
      : []),
  ]

  const openMenu = (e: MouseEvent<HTMLButtonElement>) => {
    if (menuAt) return setMenuAt(null)
    const box = e.currentTarget.getBoundingClientRect()
    setMenuAt({ x: box.right, y: box.bottom + 4 })
  }

  return (
    <div className={inProfile ? 'cinfo-actions' : 'convo-actions'}>
      {canCall && !inProfile && <CallButtons conversation={c} canStart={canStartMeeting} compact />}
      {/* 手机上群成员在资料页的「成员」里，头部省一个位置 */}
      {c.type === 'group' && !inProfile && !onProfile && <GroupPeopleButton conversation={c} onAdd={() => setDialog('add')} />}
      {!inProfile && topics.length > 0 && (
        // 这个频道的话题（话题、工作组里是子话题）：点开一个列表（图标、名字、未读），选了就进去
        <button
          ref={topicsButton}
          type="button"
          className="convo-people convo-topics"
          title={t(`${topicList}.listTitle`)}
          aria-label={
            topicsUnread > 0
              ? t(`${topicList}.listButtonUnread`, { count: topics.length, unread: topicsUnread })
              : t(`${topicList}.listButton`, { count: topics.length })
          }
          aria-haspopup="menu"
          aria-expanded={topicsAt !== null}
          onPointerDown={(e) => {
            if (topicsAt) e.stopPropagation()
          }}
          onClick={() => {
            if (topicsAt) return setTopicsAt(null)
            const box = topicsButton.current?.getBoundingClientRect()
            if (box) setTopicsAt({ x: box.right, y: box.bottom + 4 })
          }}
        >
          <TopicsIcon />
          {isTopic && !mobile && <span className="convo-topics-label">{t('subtopics.button', { count: topics.length })}</span>}
          {/* 角上的紫色数字只给未读（像别的未读数），不是话题有几个：以前显示话题数，用户以为有新消息 */}
          {topicsUnread > 0 && <span className="convo-people-count convo-topics-unread">{topicsUnread > 99 ? '99+' : topicsUnread}</span>}
        </button>
      )}
      {topicsAt && (
        <ConvoMenu
          x={topicsAt.x}
          y={topicsAt.y}
          alignRight
          label={t(`${topicList}.listTitle`)}
          items={[
            ...topics.map((x) => {
              const unread = unreadWithSubs(siblings, x)
              return {
                key: x.id,
                label: unread > 0 ? `${x.name ?? ''} (${unread > 99 ? '99+' : unread})` : (x.name ?? ''),
                icon: <ChannelIcon conversation={x} />,
                onSelect: () => navigate(`/t/${x.teamId}/c/${x.id}`),
              }
            }),
            ...(canOpen
              ? [{ key: 'new-topic', label: t(`${topicList}.new`), icon: <PlusIcon />, separated: true, onSelect: () => setNewTopic(true) }]
              : []),
            ...workgroupItem,
          ]}
          onClose={(restoreFocus) => {
            setTopicsAt(null)
            if (restoreFocus) topicsButton.current?.focus()
          }}
        />
      )}
      {canOpen && <TopicDialog channel={c} open={newTopic} onClose={() => setNewTopic(false)} />}
      {canOpenGroup && <TopicDialog channel={c} workgroup open={newWorkgroup} onClose={() => setNewWorkgroup(false)} />}
      {topicActions.dialogs}
      {/* 手机上频道的成员数在资料页的「成员」里，头部省一个位置 */}
      {channel && !inProfile && !onProfile && (
        <button
          type="button"
          className="convo-people"
          title={t('chat.channelMembers')}
          aria-label={t('chat.channelMembersCount', { count: c.memberIds.length })}
          onClick={onManage}
        >
          <UsersIcon />
          <span className="convo-people-count">{c.memberIds.length}</span>
        </button>
      )}
      {inProfile ? (
        // 资料页（手机，像 Telegram、WhatsApp 的资料页）：常用的（新话题、工作组、置顶、加人）在名字下面排一行，
        // 字短一点（「置顶」）；退出、删除这些红字的放在下面一张卡片里，不和常用的挤在一起
        <>
          <div className="cinfo-quick" role="group" aria-label={t('chat.moreOptions')}>
            {otherItems.filter((x) => !x.danger && x.key !== 'files' && x.key !== 'manage').map((item) => (
              <button key={item.key} type="button" className="cinfo-quick-item" disabled={item.disabled} onClick={item.onSelect}>
                <span className="cinfo-quick-icon" aria-hidden="true">{item.icon}</span>
                <span className="cinfo-quick-label">{item.key === 'pin' ? t(c.pinned ? 'chat.unpin' : 'chat.pinShort') : item.label}</span>
              </button>
            ))}
          </div>
          {otherItems.some((x) => x.danger) && (
            <div className="cinfo-card cinfo-danger" role="group" aria-label={t('chat.dangerActions')}>
              {otherItems.filter((x) => x.danger).map((item) => (
                <button key={item.key} type="button" className="cinfo-row is-danger" disabled={item.disabled} onClick={item.onSelect}>
                  <span className="cinfo-row-icon" aria-hidden="true">{item.icon}</span>
                  <span className="cinfo-row-label">{item.label}</span>
                </button>
              ))}
            </div>
          )}
        </>
      ) : (<>
      <button
        ref={moreButton}
        type="button"
        className="icon-button"
        title={t('chat.moreOptions')}
        aria-label={t('chat.moreOptions')}
        aria-haspopup={mobile ? 'dialog' : 'menu'}
        aria-expanded={mobile ? undefined : menuAt !== null}
        // 菜单开着时点 ⋯：别让「点到别处」先把菜单关掉再被这一下点开
        onPointerDown={(e) => {
          if (menuAt) e.stopPropagation()
        }}
        onClick={mobile ? (onProfile ?? (() => setSheet(true))) : openMenu}
      >
        <MoreIcon />
      </button>
      {mobile ? (
        // 手机从底部升起
        <Sheet open={sheet} onClose={() => setSheet(false)} side="bottom" label={t('chat.moreOptions')}>
          <p className="sheet-title name-clip">{title}</p>
          {notifyItems.length > 0 && !inProfile && (
            <div className="me-list" role="group" aria-label={t('chat.notifications')}>
              {notifyItems.map((item) => (
                <SheetRow key={item.key} item={item} onDone={() => setSheet(false)} />
              ))}
            </div>
          )}
          <div className="me-list">
            {(inProfile ? otherItems.filter((x) => x.key !== 'files' && x.key !== 'manage') : otherItems).map((item) => (
              <SheetRow key={item.key} item={item} onDone={() => setSheet(false)} />
            ))}
          </div>
        </Sheet>
      ) : (
        menuAt && (
          <ConvoMenu
            x={menuAt.x}
            y={menuAt.y}
            alignRight
            label={t('chat.moreOptions')}
            items={[...notifyItems, ...otherItems]}
            onClose={(restoreFocus) => {
              setMenuAt(null)
              if (restoreFocus) moreButton.current?.focus()
            }}
          />
        )
      )}
      </>)}
      {/* 小群加人；频道加人在「管理频道」的成员页里 */}
      {c.type === 'group' && <AddToGroupDialog conversation={c} open={dialog === 'add'} onClose={() => setDialog(null)} />}
      {channel && <DeleteChannelDialog conversation={c} home={home} open={dialog === 'delete'} onClose={() => setDialog(null)} />}
      {c.type === 'group' && <DissolveGroupDialog conversation={c} open={dialog === 'dissolve'} onClose={() => setDialog(null)} />}
      {!channel && (
        <>
          <ClearHistoryDialog conversationId={c.id} open={dialog === 'clear'} onClose={() => setDialog(null)} />
          <ClearHistoryDialog
            conversationId={c.id}
            mode="remove"
            open={dialog === 'remove'}
            onClose={() => setDialog(null)}
            onCleared={() => navigate(home, { replace: true })}
          />
        </>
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
                leave.mutate(c.id)
              }
            >
              {t('chat.leaveConfirm')}
            </Button>
          </>
        }
      >
        <p className="dialog-text">{t('chat.leavePrivateBody')}</p>
        {heir && <p className="dialog-text">{t('chat.leaveOwnerBody', { name: people.get(heir)?.displayName ?? t('chat.formerMember') })}</p>}
        <ErrorNotice error={leave.error} />
      </Dialog>
    </div>
  )
}

/** 手机底部列表里的一行（和电脑上 ⋯ 下拉菜单的一项是同一份数据） */
function SheetRow({ item, onDone }: { item: ConvoMenuItem; onDone: () => void }) {
  return (
    <button
      type="button"
      className={`me-row${item.danger ? ' me-row-danger' : ''}`}
      aria-pressed={item.checked}
      disabled={item.disabled}
      onClick={() => {
        onDone()
        item.onSelect()
      }}
    >
      {item.icon}
      {item.label}
      {item.checked && <CheckIcon className="more-check" />}
    </button>
  )
}
