// 安卓 App 外壳提供的接口（mobile/android/.../ChatShellPlugin.java，两边一起改）。
// 在浏览器和桌面版里为 undefined，调用前先判断。旧外壳可能没有后来加的方法，那些方法都标成可选，调之前看一下在不在。
// 不引入 @capacitor/core：外壳在页面加载前已经把 window.Capacitor 注入好了

export type PushProvider = 'fcm' | 'hms' | 'none'

export interface NativeInfo {
  version: string
  versionCode: number
  platform: 'android'
  pushProvider: PushProvider
  /** 开发版（app.chat.mobile.dev） */
  dev: boolean
  /**
   * 网页的 <input type=file accept="image/*|video/*" capture> 由外壳开系统相机，拍的存进相册 DCIM/Chat。
   * 旧外壳没有这一项：那时 WebView 里录的视频是黑的，只能拍照
   */
  nativeCamera?: boolean
  /** 输入框「+」弹 App 自己的相册面板（listGallery 等）。旧外壳没有这一项：「+」弹选择菜单 */
  gallery?: boolean
  /** 相册面板由外壳原生画（openGallerySheet，0.5.0 起）。没有这一项时用网页画的面板（chat/GalleryPanel） */
  gallerySheet?: boolean
  /** 通话画面由外壳原生画（openNativeCall，0.5.0 起）。没有这一项时网页自己连 LiveKit（calls/CallView） */
  nativeCall?: boolean
  /** 0.11.0 起「拍照」「录像」打开 App 自己画的相机（camera/live，和网页的相机一样），能录视频消息 */
  nativeCameraUi?: boolean
  /** 外壳自己把相册、分享进来的大文件分片传到后端（uploadFile，0.6.0 起）。没有这一项时网页把文件读进内存再传，最多 100 MB */
  nativeUpload?: boolean
  /**
   * 0.8.2 起：readGalleryFile、readSharedFile 真的按 offset 读，结尾之后给空串。
   * 旧外壳把 offset 一律当成 0（Capacitor 的 getLong 不认 Integer）：超过一段（512 KB）的文件读出来是开头一段重复几遍，
   * 图片解不开、变成文件卡片；接着读到空串为止会一直读下去（面板卡在「正在准备 100%」）。
   * 没有这一项时网页不用外壳的相册面板，改用系统的选图界面
   */
  readOffsets?: boolean
  /**
   * 0.8.0 起：消息推送的 sound=off、来电推送的 silent=true 用不响、不震动的通知渠道，
   * 有 openNotificationSettings。旧外壳没有这一项：声音跟着系统的渠道设置走，设置页里关不掉
   */
  quietSounds?: boolean
  /**
   * 外壳能在手机上把大视频压成 720p 的 MP4（compressVideo，0.7.0 起）。网页现在不用它了：视频传原片，服务器转播放版（后端 VideoPlays）。
   * 外壳那边的代码还在，以后出新安装包时可以去掉
   */
  nativeCompress?: boolean
  /**
   * 原生相册面板里有「拍照」「录像」两格（0.8.1 起）：输入框旁边不再单放相机按钮。
   * 没有这一项的旧外壳录视频只能靠那个按钮，还留着
   */
  sheetCamera?: boolean
  /**
   * 0.12.0 起看视频能全屏：外壳接住网页的全屏（WebView 的 onShowCustomView），藏起状态栏，横拍的转横屏，返回键退出。
   * 旧外壳没有这一项：Capacitor 一请求就退回来，全屏键按了没反应，所以不显示
   */
  videoFullscreen?: boolean
  /** 0.13.5 起有 haptic（系统触感）。没有这一项的旧外壳：网页的 navigator.vibrate 不震（App 没有震动权限） */
  haptics?: boolean
  /** 0.13.6 起有 playUiSound：界面音由 App 放，跟着手机的铃声走（静音、振动时不响） */
  uiSounds?: boolean
}

/** 外壳那边的文件从哪来：相册面板里选的、分享进来的、外壳压好的视频（compressVideo） */
export type ShellSource = 'gallery' | 'share' | 'compressed'

/** 原生通话画面里的一个人（网页查好的名字、头像、部门） */
export interface NativeCallPerson {
  id: string
  name: string
  avatarUrl: string | null
  dept: string | null
}

/**
 * 原生通话的事：自己点了挂断（网页告诉服务器）、要新的入场券（网页重新 join）、房间里现在有谁（网页查人）、第一次连上
 */
export type NativeCallEvent =
  | { action: 'hangUp' | 'needToken' | 'connected'; callId: string }
  | { action: 'participants'; callId: string; userIds: string[] }

/** 原生相册面板的事件：选好了（拍好了、选了文件）交给网页读，或者面板关了 */
/** send 带 preview（那一格的 id）时不是「发送」，是点了那一格看大图（0.8.2 起，网页开面板时传了 preview: true） */
export type GallerySheetEvent =
  | { action: 'send'; items: GalleryItem[]; preview?: string }
  | { action: 'create'; kind: 'xlsx' | 'docx' | 'pptx' }
  | { action: 'closed' }

/** 相册权限：全部、部分（安卓 14 起「只允许选定的照片」）、没给 */
export type GalleryAccess = 'full' | 'partial' | 'denied'

/** 手机相册里的一张照片或一段视频（原生面板里「文件」选的是 file）。id 只在外壳里有意义 */
export interface GalleryItem {
  id: string
  kind: 'image' | 'video' | 'file'
  name: string
  type: string
  size: number
  width: number
  height: number
  durationMs?: number
  /** 0.11.0 起 App 自己的相机录的视频消息：网页不放进输入框，直接按视频消息发 */
  round?: boolean
}

/** 手动检查更新的结果：已是最新、有新版本（外壳弹窗问）、必须更新（外壳挡住 App）、清单拿不到、正在下载 */
export type UpdateStatus = 'latest' | 'available' | 'required' | 'failed' | 'busy'

export type PushTokenResult =
  | { provider: 'fcm' | 'hms'; token: string }
  | { provider: 'none'; reason: 'no-services' | 'denied' | 'not-configured' }

/** 在后台待多久以后再打开要验证：立即、1 分钟、5 分钟、15 分钟 */
export const LOCK_AFTER_CHOICES = [0, 60, 300, 900] as const
export type LockAfter = (typeof LOCK_AFTER_CHOICES)[number]
export interface LockSettings {
  enabled: boolean
  afterSeconds: LockAfter
}

/** 别的 App 分享进来的一样东西。文件已经在外壳的缓存里，用 readSharedFile 一段一段读 */
export type SharedItem = { kind: 'text'; text: string } | { kind: 'file'; id: string; name: string; type: string; size: number }

export interface ListenerHandle {
  remove(): Promise<void> | void
}

export interface ChatNativeBridge {
  getInfo(): Promise<NativeInfo>
  /** 网页的深浅色：外壳给状态栏、底部手势条配色 */
  setTheme(options: { theme: 'dark' | 'light' }): Promise<void>
  /** 第一屏画好了：外壳收起启动画面（0.13.2 起有，旧外壳没有） */
  appReady?(): Promise<void>
  /** 轻震一下（0.13.5 起，网页用 native/haptic.ts）：press 是长按拿起，ready 是下拉刷新拉够了 */
  haptic?(options: { kind: 'press' | 'ready' }): Promise<void>
  /** 放一个界面音（0.13.6 起），跟着手机的铃声走；played 为 false 是手机静音、振动或者铃声为 0 */
  playUiSound?(options: { name: 'refresh' }): Promise<{ played: boolean }>
  /** 点了通知、链接打开 App、分享进来时外壳让网页跳到站内路径 */
  addListener(event: 'navigate', callback: (event: { url: string }) => void): Promise<ListenerHandle> | ListenerHandle
  /**
   * 系统来电界面上点了接听或拒绝。接听时网页接这个通话（callStore.accept(callId)）；
   * 拒绝时外壳已经自己告诉了后端，网页只停止响铃
   */
  addListener(
    event: 'call',
    callback: (event: { action: 'accept' | 'decline'; callId: string; conversationId: string }) => void,
  ): Promise<ListenerHandle> | ListenerHandle
  /** 只有开发版：delaySeconds 秒后弹一个模拟来电 */
  debugIncomingCall?(options: { callerName: string; delaySeconds?: number }): Promise<void>
  /** 推送服务换了 token：网页重新登记 */
  addListener(event: 'pushToken', callback: (event: { provider: 'fcm' | 'hms'; token: string }) => void): Promise<ListenerHandle> | ListenerHandle
  /** 这台手机的推送 token（先要通知权限）；收不到时给原因 */
  getPushToken?(): Promise<PushTokenResult>
  /** 读完一个会话：清掉它在通知栏里的通知 */
  clearNotifications?(options: { conversationId: string }): Promise<void>
  /**
   * 分享进来的东西：调 finishShare 之前每次取都是同一份。tooLarge 是超过上限没带上的文件名（maxBytes 是网页给的上限，
   * 0.6.0 起的外壳才认；不给是 25 MB、视频 100 MB），
   * failed 是读不出来的（分享方没给权限之类），ignored 是超过 10 个没带上的个数
   */
  takeSharedItems?(options?: { maxBytes?: number }): Promise<{ items: SharedItem[]; tooLarge: string[]; failed?: string[]; ignored: number }>
  /** 分享的东西已经放进输入框了：外壳删掉缓存。在这之前再取还是同一份（页面中途刷新也不丢） */
  finishShare?(): Promise<void>
  /** 读分享进来的文件的一段（最多 512 KB），读到头 base64 是空串 */
  readSharedFile?(options: { id: string; offset: number; length: number }): Promise<{ base64: string }>
  /**
   * 0.13.0 起：剪贴板里有没有图片（只看说明不读内容，安卓 12 起不弹「已粘贴」）。stamp 是复制的时间，用来认「还是那一张」。
   * 只在 App 在前台、有焦点时准
   */
  clipboardImage?(): Promise<{ image: boolean; stamp: number }>
  /** 0.13.0 起：用户点了「粘贴图片」才调，读剪贴板里的第一张图复制到缓存，再用 readClipboardFile 按段读 */
  takeClipboardImage?(): Promise<{ found: true; id: string; name: string; type: string; size: number } | { found: false; tooLarge?: boolean }>
  /** 读 takeClipboardImage 复制好的图片的一段（最多 512 KB），读到头 base64 是空串 */
  readClipboardFile?(options: { id: string; offset: number; length: number }): Promise<{ base64: string }>
  /** 打开 App 时验证身份的设置；available 为 false 表示手机没设锁屏 */
  getLockSettings?(): Promise<LockSettings & { available: boolean }>
  /** 从关到开时外壳先验证一次，没通过返回原来的设置 */
  setLockSettings?(options: LockSettings): Promise<{ enabled: boolean; afterSeconds: number }>
  /** 进入通话：外壳开前台服务（通知栏常驻「通话中」），App 切到后台通话也不断 */
  callStarted?(options: { video: boolean }): Promise<void>
  /** 离开通话：外壳关掉前台服务，听筒 / 扬声器还原 */
  callEnded?(): Promise<void>
  /** 通话的声音走扬声器（on）还是听筒 */
  setSpeaker?(options: { on: boolean }): Promise<void>
  /** 把通话交给外壳的原生画面（getInfo 的 nativeCall）：外壳自己连 LiveKit，事情经 nativeCall 事件回来 */
  openNativeCall?(options: {
    callId: string
    conversationId: string
    kind: 'voice' | 'video'
    /** 私聊的通话：对方断线时写「正在重连」（旧外壳不认，写「等别人加入」） */
    direct: boolean
    url: string
    token: string
    title: string
    lang: 'zh' | 'en'
    people: NativeCallPerson[]
  }): Promise<void>
  /** 查到了更多人、会话名有了 */
  updateNativeCall?(options: { callId: string; title: string; people: NativeCallPerson[] }): Promise<void>
  /** 重新 join 拿到的新入场券 */
  nativeCallToken?(options: { callId: string; url: string; token: string }): Promise<void>
  /** 回到原生通话画面（聊天顶上的「通话中」） */
  showNativeCall?(): Promise<void>
  /** 通话没了（结束、在别的设备上接了、网页这边挂了）：外壳断开、关画面 */
  closeNativeCall?(options: { callId: string }): Promise<void>
  addListener(event: 'nativeCall', callback: (event: NativeCallEvent) => void): Promise<ListenerHandle> | ListenerHandle
  /** 「更多」里的「检查更新」：有新版本外壳自己弹窗（0.2.1 起） */
  checkForUpdate?(): Promise<{ status: UpdateStatus }>
  /**
   * 系统返回键：网页在听时外壳交给网页（关菜单、关弹窗、回上一级），不听时外壳自己让 WebView 后退或放到后台。
   * 旧外壳不发这个事件（按返回键直接回桌面）
   */
  addListener(event: 'backButton', callback: () => void): Promise<ListenerHandle> | ListenerHandle
  /** 返回键到了最上一级：把 App 放到后台（不关掉）。和 backButton 一起有 */
  minimize?(): Promise<void>
  /** 相册权限现在是哪一档（不弹窗）。下面这几个和 getInfo 的 gallery 一起有 */
  galleryAccess?(): Promise<{ access: GalleryAccess; blocked: boolean }>
  /** 弹系统的权限窗要相册权限；blocked 是系统不再弹了，只能去设置里开（openAppSettings） */
  requestGalleryAccess?(): Promise<{ access: GalleryAccess; blocked: boolean }>
  /** 打开这个 App 的系统设置页 */
  openAppSettings?(): Promise<void>
  /** 打开系统里这个 App 的通知设置（换铃声、调震动），getInfo 的 quietSounds 一起有 */
  openNotificationSettings?(): Promise<void>
  /** 相册的一页：照片和视频混在一起，新的在前 */
  listGallery?(options: { offset: number; limit: number }): Promise<{ items: GalleryItem[]; more: boolean }>
  /** 一项的缩略图（JPEG 的 base64），边长 size 像素左右 */
  galleryThumbnail?(options: { id: string; size: number }): Promise<{ base64: string }>
  /** 读一项原文件的一段（最多 512 KB），读到头 base64 是空串 */
  readGalleryFile?(options: { id: string; offset: number; length: number }): Promise<{ base64: string }>
  /**
   * 弹原生相册面板（getInfo 的 gallerySheet）。面板上「发送」、拍好照片、选了文件时发 gallerySheet 事件（action send），
   * 网页按 id 用 readGalleryFile 读，期间用 gallerySheetProgress 报进度，读完 gallerySheetDone 关面板
   */
  openGallerySheet?(options: {
    room: number
    maxFileBytes: number
    maxVideoBytes: number
    bigVideoTypes: string[]
    lang: 'zh' | 'en'
    /** 网页能接「看大图」：点格子看图（交来的 send 带 preview），点圈选上。旧外壳不认，点哪里都是选上 */
    preview?: boolean
    /** 0.11.0 起：网页能收视频消息，原生相机里多一个「视频消息」模式 */
    roundNotes?: boolean
    /** 0.14.0 起：面板底下多一条「新建 表格 文档 演示」，点了发 create 事件（ADR-0041）。旧外壳不认，没有这一条 */
    newFiles?: boolean
  }): Promise<void>
  addListener(event: 'gallerySheet', callback: (event: GallerySheetEvent) => void): Promise<ListenerHandle> | ListenerHandle
  /** 读选好的原文件读到哪了（0–1）：面板上显示「正在准备 37%」 */
  gallerySheetProgress?(options: { fraction: number }): Promise<void>
  /** 读完了关面板；error 是读不出来，面板回到挑选、提示换一张 */
  gallerySheetDone?(options: { error?: 'read_failed' }): Promise<void>
  /**
   * 外壳自己把相册面板里选的（gallery）或分享进来的（share）一个文件分片传到 /api/uploads/{uploadId}（getInfo 的 nativeUpload）。
   * 网页先开始上传拿到 uploadId，传完再拿它发到会话。进度经 upload 事件来；失败 reject，code 是后端的错误码或 aborted / network / read_failed
   */
  uploadFile?(options: { source: ShellSource; id: string; uploadId: string; size: number }): Promise<{ received: number }>
  /** 不传了：正在传的那一块马上断开，uploadFile 以 aborted 结束 */
  cancelUpload?(options: { uploadId: string }): Promise<void>
  addListener(event: 'upload', callback: (event: { uploadId: string; received: number }) => void): Promise<ListenerHandle> | ListenerHandle
  /**
   * 上传前先在手机上压一个大视频（getInfo 的 nativeCompress）。job 由网页给，进度经 compress 事件来（0–1），cancelCompress 用它停。
   * 压好了返回压好的文件（source 'compressed'，再用 uploadFile 传）；不压、压不了、不划算、太慢、停掉了都是 { compressed: false }
   */
  compressVideo?(options: { source: 'gallery' | 'share'; id: string; job: string; name: string; type: string; size: number }): Promise<
    { compressed: false } | { compressed: true; source: 'compressed'; id: string; name: string; size: number; type: string }
  >
  /** 不压了：排着的不开始，正在压的马上停，compressVideo 以 { compressed: false } 结束 */
  cancelCompress?(options: { job: string }): Promise<void>
  /** 压好的文件用不上了（发出去了、删了附件）：外壳删掉缓存里那份 */
  discardCompressed?(options: { id: string }): Promise<void>
  addListener(event: 'compress', callback: (event: { job: string; fraction: number }) => void): Promise<ListenerHandle> | ListenerHandle
}

interface CapacitorGlobal {
  isNativePlatform?: () => boolean
  Plugins?: Record<string, unknown>
}

/** 从 window 上找外壳插件；导出给测试用 */
export function findNative(win: { Capacitor?: CapacitorGlobal }): ChatNativeBridge | undefined {
  const capacitor = win.Capacitor
  if (typeof capacitor?.isNativePlatform !== 'function' || !capacitor.isNativePlatform()) return undefined
  return capacitor.Plugins?.ChatShell as ChatNativeBridge | undefined
}

export const native: ChatNativeBridge | undefined =
  typeof window !== 'undefined' ? findNative(window as { Capacitor?: CapacitorGlobal }) : undefined
export const isNativeApp = native !== undefined
