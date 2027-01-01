// 和 docs/api/openapi.yaml 对应的类型
import type { ActivityItem, ActivityReadChange } from './activity'

/** 团队里的角色：admin 界面上叫「负责人」 */
export type Role = 'admin' | 'member'
export type Theme = 'system' | 'dark' | 'light'

export interface Me {
  id: string
  /** 也是登录用的 */
  email: string
  displayName: string
  companyName: string
  role: 'employee' | 'superadmin'
  locale: 'zh-CN' | 'en'
  theme: Theme
  /** 聊天背景（lib/wallpaper.ts）；没选过是 null，老服务器没有这个字段 */
  wallpaper?: string | null
  /** 自己上传的背景图片的地址（带版本号），没在用也有；没有图片是 null（老服务器没有这个字段） */
  wallpaperUrl?: string | null
  policyAccepted: boolean
  /** 头像照片地址（带版本号，换了照片地址就变）；没有照片是 null */
  avatarUrl: string | null
  /** 发送已读回执（默认开，老服务器没有这个字段就当开着）：关了别人看不到我读没读，我也看不到别人的 */
  /** 资料卡：部门由管理员定，电话自己填；没填是 null（老服务器没有这几个字段）。departments 见 ProfileDetails */
  department?: Department | null
  departments?: Department[]
  phone?: string | null
  /** 还在用管理员发的临时密码：先换成自己的密码才能用别的功能（老服务器没有这个字段就当不用） */
  mustChangePassword?: boolean
  /** 超级管理员：能开公司、停用公司、管各家公司的管理员（和 role 无关；老服务器没有这个字段就当不是） */
  platformAdmin?: boolean
  /** 个人资料页的封面照片地址（带版本号）；没有封面是 null（老服务器没有这个字段） */
  coverUrl?: string | null
}

/** 资料卡上的两项（部门、电话），没填是 null；老服务器没有这几个字段 */
/**
 * 部门（ADR-0026）：每家公司在管理后台「部门」页自己维护，中文名、英文名至少有一个，没填的是 null。
 * 显示时用 profile/details.ts 的 departmentLabel 按界面语言挑一个
 */
export interface Department {
  id: string
  nameZh: string | null
  nameEn: string | null
}

export interface ProfileDetails {
  /** 主部门：名字旁边显示的那个 */
  department?: Department | null
  /** 他在的所有部门，主部门在第一个；用 profile/details.ts 的 allDepartments 读 */
  departments?: Department[]
  phone?: string | null
}

export interface Team {
  id: string
  name: string
  /** 我在团队里的角色；公司管理员不是成员时是 null（/api/teams 只列我是成员的，所以这里一般有值） */
  role: Role | null
  memberCount: number
  /** 团队图标（logo）的地址；没有图标时是 null，显示名字的首字 */
  iconUrl?: string | null
}

/** 公司里的一个人（GET /api/users）。active = false 是已经停用的账号（只有和我同在某个会话里时才查得到） */
/** 停用的人没有电话（服务器不给） */
export interface Person extends ProfileDetails {
  id: string
  displayName: string
  email: string
  avatarUrl: string | null
  active: boolean
  /** 个人资料页的封面照片（资料卡上面那条也用它）；没有是 null（老服务器没有这个字段） */
  coverUrl?: string | null
}

export interface Member {
  userId: string
  displayName: string
  email: string | null
  role: Role
  joinedAt: string
  /** 头像照片地址；没有照片是 null */
  avatarUrl: string | null
  /** 资料卡上的主部门（中英文名，ADR-0026）；没填是 null，老服务器没有这个字段。departments 是他在的所有部门 */
  department?: Department | null
  departments?: Department[]
}

/** self：「我的笔记」，跟自己聊天，只有自己一个成员 */
export type ConversationType = 'channel' | 'group' | 'dm' | 'self'

/** 会话列表的预览（Conversation.lastMessage）。kind 见 openapi；text 是文字开头、文件名或贴纸的 emoji */
export interface LastMessage {
  seq: number
  senderId: string
  kind: 'text' | 'file' | 'sticker' | 'call' | 'system' | 'deleted' | 'meeting' | 'round'
  text: string
}

export interface Conversation {
  id: string
  /** 只有频道属于团队；私聊和小群（聊天）是 null */
  teamId: string | null
  type: ConversationType
  name: string | null
  topic: string | null
  isPrivate: boolean
  isDefault: boolean
  lastSeq: number
  lastReadSeq: number
  unreadCount: number
  lastMessageAt: string | null
  /** 列表里名字下面那一句：我看得到的最后一条消息；还没有消息是 null。老服务器没有这个字段 */
  lastMessage?: LastMessage | null
  memberIds: string[]
  /** 未读里 @我 或 @all 的条数 */
  mentionCount: number
  /** 自己置顶了这个会话 */
  pinned: boolean
  /** 置顶的顺序，越小越靠上；没置顶是 null。只在同一份列表（同一个团队或聊天）里能比 */
  pinPosition: number | null
  /** 下面那一组（聊天的「最近」、团队的「频道」）里自己手动排的位置，越小越靠上；没排过是 null（排在有位置的前面，照默认顺序） */
  recentPosition: number | null
  /** 这个会话的通知：all 每条都提醒，mentions 只在 @我 时，none 不提醒（频道、话题也一样） */
  notifyLevel: NotifyLevel
  /** 谁能发消息：everyone 所有成员；leaders 公告模式，只有负责人（团队负责人和在团队里的公司管理员）。私聊和小群总是 everyone */
  postPolicy: PostPolicy
  /** 置顶在会话顶部的消息，最新置顶的在前，最多 3 条。只有单个会话的接口（GET /api/conversations/{id}）才带，列表里没有 */
  pinnedMessages?: PinnedMessage[]
  /** 小群自己的图标地址（成员上传的）；没有是 null，这时用其他成员的头像拼一个。私聊和频道总是 null */
  iconUrl?: string | null
  /** 谁建的；频道主转让后是新的频道主。选人的频道只有他能管（改名、加人、移人、删除、转让）；他不在频道里了，频道里的负责人接手 */
  createdBy?: string | null
  /** 自己清空聊天记录到的位置：号不超过它的消息自己看不到（只对自己删除）。没清空过是 0 */
  clearedSeq?: number
  /** 小群的群主（能设管理员、转让、解散）；私聊、频道是 null。老服务器没有这个字段 */
  ownerId?: string | null
  /** 小群的管理员（能移出普通成员、锁定）；私聊、频道是空的 */
  adminIds?: string[]
  /** 谁能改群名、图标、拉人：everyone 群里所有人，admins 只有群主和管理员 */
  managePolicy?: ManagePolicy
  /** 频道下面的话题：所属频道的 id 和现在的名字；频道和聊天是 null。老服务器没有这个字段 */
  parentId?: string | null
  parentName?: string | null
  /** 话题的图标：一个表情；没有是 null（显示 #） */
  topicIcon?: string | null
  /** 话题关闭了：只有开它的人和能管频道的人还能发言 */
  closed?: boolean
  /** 频道里谁能开话题：everyone 所有成员，managers 只有能管这个频道的人 */
  topicPolicy?: TopicPolicy
  /** 频道里的工作组（ADR-0035，也有 parentId）：成员由频道主单独选，只有选进来的人看得到。老服务器没有这个字段 */
  workgroup?: boolean
  /**
   * 话题、工作组、子话题最上面的频道和它的名字（ADR-0037）。子话题的 parentId 是上一级的话题或工作组，和 channelId 不一样。
   * 频道和聊天是 null，老服务器没有
   */
  channelId?: string | null
  channelName?: string | null
  /** 是工作组里的子话题：只有这个工作组的人看得到 */
  parentWorkgroup?: boolean
}

export type ManagePolicy = 'everyone' | 'admins'

export type TopicPolicy = 'everyone' | 'managers'

/** 会话顶部横幅里的一条置顶消息 */
export interface PinnedMessage {
  messageId: string
  /** 点横幅跳到消息用（?m=<messageId>&seq=<seq>） */
  seq: number
  senderId: string
  /** 消息开头最多 100 字；没有文字是第一个附件的文件名；贴纸是它配的 emoji */
  excerpt: string
  createdAt: string
  pinnedBy: string
  /** 是贴纸消息（旧数据里可能没有这个字段） */
  sticker?: boolean
}

export type PostPolicy = 'everyone' | 'leaders'

export type NotifyLevel = 'all' | 'mentions' | 'none'

export interface Attachment {
  id: string
  fileName: string
  mimeType: string
  size: number
  /** 图片，或者服务器截了封面的视频才有；已经按拍摄方向换算过 */
  width: number | null
  height: number | null
  /** 能在页面里直接显示的图片（png、jpeg、gif、webp，按文件内容判断） */
  image: boolean
  /** 有缩略图（/api/files/{id}/thumbnail）；视频的缩略图就是封面 */
  thumbnail: boolean
  /** 有值就是语音消息：时长（毫秒），消息里显示成播放条 */
  durationMs?: number | null
  /** 语音的波形：每格一个 0–9 的数字 */
  waveform?: string | null
  /** 视频的时长（毫秒），服务器截封面时量的；老视频、量不出来是 null。圆形视频消息量不出来时是录的那端量的 */
  videoMs?: number | null
  /** 圆形视频消息（手机上按住录的正方形小视频，聊天里画成圆） */
  round?: boolean
  /** 第几版：在聊天里编辑过就大于 1（ADR-0039）；以前存在本机的消息没有，就是 1 */
  version?: number
  /** 最新这一版谁改的、什么时候 */
  editedBy?: string
  editedAt?: string
  /** 图片、视频的原片留到什么时候，之后只留压缩版（ADR-0045）；没有就是没有期限 */
  originalUntil?: string
  /** 原片已经换成压缩版了：下载到的就是它 */
  compressed?: boolean
}

export interface SearchHit {
  messageId: string
  conversationId: string
  /** 频道所在的团队；私聊和小群是 null */
  teamId: string | null
  seq: number
  senderId: string
  body: string
  /** 是附件文件名匹配上的时候，那个文件名 */
  fileName: string | null
  createdAt: string
}

export interface SearchPage {
  results: SearchHit[]
  hasMore: boolean
}

/** 消息提示音、来电铃声的名字（和后端 Sounds.java 一样），off 是不响 */
export type MessageSound = 'chime' | 'drop' | 'tap' | 'off'
export type CallSound = 'classic' | 'soft' | 'bright' | 'off'

/** 通知设置，跟着账号走。免打扰：每天的时段和「哪几天全天」是两个互不相干的开关 */
export interface NotificationSettings {
  quietEnabled: boolean
  /** HH:mm */
  quietFrom: string
  quietTo: string
  quietDaysEnabled: boolean
  /** 1 = 周一……7 = 周日 */
  quietDays: number[]
  timeZone: string
  /** 消息提示音，off 是不响（声音文件 public/sounds/message-<名字>.wav） */
  messageSound: MessageSound
  /** 来电铃声，off 是不响（来电窗口照样弹；public/sounds/call-<名字>.wav） */
  callSound: CallSound
}

/** 表情面板「最近用过」一开始放的几个（还没用过别的表情时）。回应可以用任意一个 emoji */
export const REACTION_EMOJI = ['👍', '❤️', '😂', '😆', '😮', '😢', '😡', '🙏', '🎉', '👀'] as const
/** 鼠标移上去的工具栏、手机操作层里那一排常用表情（只在这一处定义），还没放过别的表情时用；显示时走 chat/quickEmoji.ts，放过的排到最左边 */
export const QUICK_EMOJI = ['👍', '❤️', '😆', '😮', '😢', '😡'] as const

export interface Reaction {
  emoji: string
  userIds: string[]
}

export interface ReplyPreview {
  id: string
  senderId: string
  body: string
  deleted: boolean
  /** 引用的是贴纸时才有：那张贴纸（body 是空的） */
  sticker?: StickerInfo | null
  /** 原消息带附件时：它的第一个附件（引用里显示图片的小图）；撤回了、没有附件时没有 */
  attachment?: Attachment | null
}

/** 贴纸消息里的贴纸：发出时的样子，贴纸后来被删也照样显示 */
export interface StickerInfo {
  id: string
  packId: string
  /** 透明背景的 PNG，内容不会变 */
  url: string
  width: number
  height: number
  emoji: string | null
}

/**
 * 消息里引用的文件位置（ADR-0038）：page 是第几页（PPT 是第几张）；表格是 sheet 加 cell（「B2」），text 是引用时格子里的字。
 * 文件撤回了 attachment 是 null，别的都没有
 */
export interface FileQuote {
  attachment: Attachment | null
  messageId?: string
  senderId?: string
  sentAt?: string
  /** 引用的是第几版（ADR-0039），只是记着；点开是最新的一版 */
  version?: number
  page?: number
  sheet?: string
  cell?: string
  text?: string
}

/** 跟着问题一起发的工作（ADR-0044）：发的时候的样子，以后不跟着变 */
export interface WorkCard {
  itemId: string
  title: string
  /** urgent、important、normal，或者自己加的优先级的名字 */
  priority: string
  color: string
  /** 状态的代号（work/rules.ts 的 StatusCode） */
  status: string
  /** yyyy-mm-dd */
  due: string
  content?: string
  returnReason?: string
  files?: string[]
}

export interface Message {
  id: string
  conversationId: string
  /** 创建时的号，永远不变 */
  seq: number
  /** 最后一次变化（编辑、撤回、表情、回复数）的号 */
  updatedSeq: number
  senderId: string
  clientMsgId: string
  /** 撤回后是空字符串 */
  body: string
  /** 回复了哪条消息；replyTo 是它的预览（谁发的、开头一段，撤回了就只剩 deleted） */
  replyToId: string | null
  replyTo: ReplyPreview | null
  mentionIds: string[]
  mentionsAll: boolean
  reactions: Reaction[]
  /** 撤回后是空的 */
  attachments: Attachment[]
  editedAt: string | null
  deletedAt: string | null
  createdAt: string
  /**
   * 到这个时间（服务器时间）为止还能编辑、撤回，默认发出后 24 小时。null：不能改（系统消息、已撤回、贴纸不能编辑）
   * 或不限时；旧数据里可能没有这个字段。过没过用 lib/serverClock 的 passed() 判断
   */
  editableUntil?: string | null
  recallableUntil?: string | null
  /** 通话记录；普通消息是 null（旧数据里可能没有这个字段） */
  call?: CallInfo | null
  /** 系统消息（改群名、改频道、成员进出）才有；body 是空的，senderId 是操作的人（成员进出时就是那个人）。普通消息是 null 或没有这个字段 */
  systemEvent?: SystemEvent | null
  /** 转发来的消息才有：原来的发送人和会话，只用来显示「转发自 某某」；普通消息是 null 或没有这个字段 */
  forwardedFrom?: { senderId: string; conversationId: string } | null
  /** 贴纸消息才有（body 是空的，不能编辑）；普通消息是 null 或没有这个字段，撤回后也是 null */
  sticker?: StickerInfo | null
  /**
   * 正文里网址的卡片（服务器抓的网页标题、简介、图）。没有网址、发的人点了 ×、网页拿不到预览时是 null；
   * 刚发出时可能还没有，服务器抓到了再推 message.updated 补上
   */
  linkPreview?: LinkPreview | null
  /** 引用了文件里的一个位置才有 */
  fileQuote?: FileQuote | null
  /** 「问 Head」带着的那项工作才有 */
  workCard?: WorkCard | null
}

/** 链接卡片。title、description 至少有一个；image 是服务器缩小过的图（最长边 720） */
export interface LinkPreview {
  url: string
  title: string | null
  description: string | null
  siteName: string | null
  image: { url: string; width: number; height: number } | null
}

export type CallKind = 'voice' | 'video' | 'meeting'

/** 通话记录（Message.call） */
export interface CallInfo {
  callId: string
  kind: CallKind
  callerId: string
  answered: boolean
  endReason: 'completed' | 'missed' | 'declined' | 'cancelled'
  durationSeconds: number
  participantCount: number
}

/** 进通话房间的入场券 */
export interface JoinInfo {
  callId: string
  conversationId: string
  kind: CallKind
  /** 私聊的通话：对方断线时服务器等他 30 秒，画面上写「正在重连」 */
  direct?: boolean
  livekitUrl: string
  token: string
}

/** 会话里进行中的通话 */
/** GET /api/calls/ringing 的一项；quiet：我在免打扰（或专注时间）里，来电照样弹、不响铃 */
export interface RingingCall {
  callId: string
  conversationId: string
  kind: 'voice' | 'video'
  callerId: string
  quiet: boolean
}

export interface ActiveCall {
  callId: string
  conversationId: string
  kind: CallKind
  startedBy: string
  startedAt: string
  participantIds: string[]
}

/** 按 type 分开画；以后可能加新的 type，不认识的不显示 */
export type SystemEvent =
  | { type: 'renamed'; name: string | null }
  | { type: 'channel_renamed'; name: string | null }
  | { type: 'topic_changed'; name: null }
  /** 频道下面的话题改了名（name 是新名字）、关闭、重新打开 */
  | { type: 'topic_renamed'; name: string | null }
  | { type: 'topic_closed' | 'topic_reopened'; name: null }
  | { type: 'post_policy_changed'; name: null; postPolicy: PostPolicy }
  | { type: 'member_joined' | 'member_left'; name: null; userId: string }
  | { type: 'message_pinned' | 'message_unpinned'; name: null; messageId: string }
  /** 小群里有人拉人进来：发送人是拉人的人，userIds 是被拉进来的人 */
  | { type: 'group_members_added'; name: null; userIds: string[] }
  /** 小群里有人退出：发送人就是退出的人 */
  | { type: 'group_member_left'; name: null }
  /** 小群里的身份变化：发送人是操作的人，userId 是被操作的人（被移出、成了群主、设为 / 取消管理员） */
  | { type: 'group_member_removed' | 'group_owner_changed' | 'group_admin_added' | 'group_admin_removed'; name: null; userId: string }
  /** 打开、关闭「只有群主和管理员能改群名、图标、拉人」 */
  | { type: 'group_locked' | 'group_unlocked'; name: null }
  /** 日历里建了关联这里的会议：发送人是组织者，name 是标题。聊天里显示成会议卡片 */
  | { type: 'meeting_scheduled'; name: string | null; meeting: MeetingInfo }
  /** 有人往频道文件库传了新文件或新版本（ADR-0029）：发送人是传的人，name 是文件名 */
  | { type: 'file_updated'; name: string | null; file: FileNotice }

/**
 * 频道里的文件更新提醒：itemId 点了打开的文件（合了好几个新文件时是第一个），version 第几版，added 是新传的文件；
 * changes 是一小时内又传了几次新版本合成了这一条，files 是接着传了几个新文件合成了这一条
 */
export interface FileNotice {
  itemId: string
  name: string
  mimeType?: string | null
  version: number
  note?: string | null
  added: boolean
  changes: number
  files: number
}

/** 会议卡片上的东西（建的时候记下的，后来改了时间以日历为准） */
export interface MeetingInfo {
  eventId: string
  title: string
  startsAt: string
  endsAt: string
  allDay: boolean
  online: boolean
}

export interface MessagePage {
  messages: Message[]
  hasMore: boolean
  /** 这一页之后，会话已同步到第几号；翻历史时是 null */
  syncSeq: number | null
  /** 只在补拉（after=）时有：自己（在别的设备上）只对自己删掉的消息，要从列表里拿掉 */
  hiddenIds?: string[]
  /** 自己清空聊天记录到的位置，号不超过它的消息要拿掉 */
  clearedSeq?: number
}

/** WebSocket 推送的事件，见 docs/events.md */
export type RealtimeEvent =
  | { type: 'message.created'; conversationId: string; seq: number; occurredAt: string; data: Message }
  | { type: 'message.updated'; conversationId: string; seq: number; occurredAt: string; data: Message }
  | { type: 'read.updated'; conversationId: string; seq: null; occurredAt: string; data: { lastReadSeq: number } }
  /** 自己在别的设备上只对自己删掉了几条消息 */
  | { type: 'messages.hidden'; conversationId: string; seq: null; occurredAt: string; data: { messageIds: string[] } }
  /** 自己在别的设备上清空了这个聊天的记录 */
  | { type: 'conversation.cleared'; conversationId: string; seq: null; occurredAt: string; data: { clearedSeq: number } }
  | { type: 'read.receipt'; conversationId: string; seq: null; occurredAt: string; data: { userId: string; lastReadSeq: number } }
  /** 会话里有人开始 / 停止打字（不带内容，不存库） */
  | { type: 'typing'; conversationId: string; seq: null; occurredAt: string; data: { userId: string; typing: boolean } }
  | { type: 'conversation.added'; conversationId: string; seq: null; occurredAt: string; data: Conversation }
  | { type: 'conversation.updated'; conversationId: string; seq: null; occurredAt: string; data: Conversation }
  | { type: 'chats.order'; conversationId: null; seq: null; occurredAt: string; data: { ids: string[] } }
  | { type: 'channels.order'; conversationId: null; seq: null; occurredAt: string; data: { teamId: string; ids: string[] } }
  | { type: 'topics.order'; conversationId: null; seq: null; occurredAt: string; data: { channelId: string; ids: string[] } }
  | { type: 'teams.order'; conversationId: null; seq: null; occurredAt: string; data: { ids: string[] } }
  | { type: 'conversation.removed'; conversationId: string; seq: null; occurredAt: string; data: { clearedSeq?: number } }
  | { type: 'conversation.renamed'; conversationId: string; seq: null; occurredAt: string; data: { name: string | null } }
  | { type: 'conversation.icon'; conversationId: string; seq: null; occurredAt: string; data: { iconUrl: string | null } }
  | {
      type: 'conversation.changed'
      conversationId: string
      seq: null
      occurredAt: string
      data: {
        name: string | null
        topic: string | null
        postPolicy: PostPolicy
        topicIcon?: string | null
        closed?: boolean
        topicPolicy?: TopicPolicy
        /** 现在的频道主（转让后变）；老服务器不带 */
        createdBy?: string | null
      }
    }
  | { type: 'conversation.members'; conversationId: string; seq: null; occurredAt: string; data: { memberIds: string[] } }
  | {
      type: 'conversation.group'
      conversationId: string
      seq: null
      occurredAt: string
      data: { ownerId: string | null; adminIds: string[]; managePolicy: ManagePolicy }
    }
  | { type: 'conversation.pins'; conversationId: string; seq: null; occurredAt: string; data: { pinnedMessages: PinnedMessage[] } }
  | {
      type: 'presence.changed'
      conversationId: null
      seq: null
      occurredAt: string
      /** online 就是 status 不是 offline（离开也算在线） */
      data: { userId: string; online: boolean; status?: 'online' | 'away' | 'busy' | 'dnd' | 'brb' | 'offline' }
    }
  /** 自己设的状态变了（发给自己所有的连接，别的设备上的菜单跟着变） */
  | { type: 'presence.chosen'; conversationId: null; seq: null; occurredAt: string; data: { status: 'auto' | 'busy' | 'dnd' | 'brb' | 'away' | 'offline' } }
  | { type: 'user.updated'; conversationId: null; seq: null; occurredAt: string; data: { userId: string; displayName: string; avatarUrl: string | null } & ProfileDetails }
  | { type: 'team.updated'; conversationId: null; seq: null; occurredAt: string; data: { teamId: string } }
  | { type: 'team.removed'; conversationId: null; seq: null; occurredAt: string; data: { teamId: string } }
  | { type: 'me.updated'; conversationId: null; seq: null; occurredAt: string; data: Pick<Me, 'displayName' | 'locale' | 'theme' | 'wallpaper' | 'wallpaperUrl' | 'avatarUrl'> & ProfileDetails }
  | { type: 'calendar.changed'; conversationId: null; seq: null; occurredAt: string; data: { eventId: string } }
  /** 贴纸包变了（packId），或者我的面板变了（packId 为 null）：重新拉 */
  | { type: 'stickers.changed'; conversationId: null; seq: null; occurredAt: string; data: { packId: string | null } }
  /** 更新内容发布了、改了、删了，或者我在别的设备上读了：重新拉 */
  | { type: 'work.changed'; conversationId: null; seq: null; occurredAt: string; data: Record<string, never> }
  | { type: 'releases.changed'; conversationId: null; seq: null; occurredAt: string; data: Record<string, never> }
  | { type: 'activity.created'; conversationId: null; seq: null; occurredAt: string; data: ActivityItem }
  | { type: 'activity.read'; conversationId: null; seq: null; occurredAt: string; data: ActivityReadChange }
  /** 只对自己删了消息、清空了聊天：和那些消息有关的动态没了 */
  | { type: 'activity.removed'; conversationId: null; seq: null; occurredAt: string; data: { ids: string[]; unreadCount: number } }
  /** 日历提醒也走这个事件，那时 conversationId 是 null */
  | { type: 'notification'; conversationId: string | null; seq: null; occurredAt: string; data: NotificationNotice }
  | { type: 'call.ringing'; conversationId: string; seq: null; occurredAt: string; data: { callId: string; kind: 'voice' | 'video'; callerId: string; quiet?: boolean } }
  | { type: 'call.updated'; conversationId: string; seq: null; occurredAt: string; data: ActiveCall }
  | { type: 'call.stopRinging'; conversationId: string; seq: null; occurredAt: string; data: { callId: string; reason: string } }
  | { type: 'call.ended'; conversationId: string; seq: null; occurredAt: string; data: { callId: string } }

/** 该提醒你的新消息（规则和浏览器推送一样，由服务器算好）。桌面版用它弹系统通知 */
export interface NotificationNotice {
  title: string
  body: string
  /** 站内路径：频道是 /t/{teamId}/c/{conversationId}，私聊和小群是 /chat/c/{conversationId} */
  url: string
  tag: string
  conversationId: string
  messageId: string
  mention: boolean
  senderId: string
  /** 编辑了消息的提醒（messageId 和原来那条一样）；新消息不带 */
  edited?: boolean
  /** 发消息的人的头像照片地址，桌面版拿来当通知图标；没有照片是 null */
  senderAvatarUrl: string | null
  /** 这个人选的提示音（off 是不响）。旧的服务器不带 */
  sound?: MessageSound
  /** 通知的号（越来越大）：桌面版断线重连后从这之后补弹（GET /api/notifications/recent）。老服务器没有 */
  noticeId?: number
}
