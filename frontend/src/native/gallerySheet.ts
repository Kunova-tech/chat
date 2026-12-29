// 安卓 App 的原生相册面板（外壳 gallery/GallerySheet.java，0.5.0 起）：打开面板、收「发送」事件、把选好的原文件按段读回来交给输入框。
// 面板在读的时候显示「正在准备 37%」，读完让它关掉。旧外壳没有这个面板，输入框用网页画的 chat/GalleryPanel
import { MAX_FILE_BYTES, MAX_GALLERY_BYTES } from '../api/files'
import { SINGLE_REQUEST_MAX } from '../api/uploads'
import { native, type GalleryItem, type ListenerHandle } from './bridge'
import { readGalleryItem } from './gallery'
import { shellCanUpload, type ShellFile } from './shellUpload'

/** 外壳有没有原生面板要的接口（还要看 getInfo 的 gallerySheet） */
export function hasGallerySheet() {
  return !!(native?.openGallerySheet && native.readGalleryFile && native.gallerySheetDone)
}

interface Options {
  /** 还能加几个附件 */
  room: number
  lang: string
  /**
   * 读好了：放进输入框。大文件（0.6.0 起的外壳）不读，交 ShellFile 由外壳自己上传。
   * tooLarge 是有的太大没带上时的上限（拍的、「文件」里选的，面板不知道上限前就交过来了），都带上了是 null。
   * preview 不是 null 时是点了一格看大图：放进输入框但不发，打开 files[preview] 的大图（能编辑）
   */
  onPicked: (files: (File | ShellFile)[], tooLarge: number | null, preview: number | null) => void
  /** 0.11.0 起 App 自己的相机里录的视频消息：读好直接发（durationMs 是时长）。不传就没有「视频消息」模式 */
  onRound?: (file: File, durationMs: number) => void
  /** 0.14.0 起点了「新建」里的一种（面板这时已经关了）。不传就没有这一条 */
  onCreate?: (kind: 'xlsx' | 'docx' | 'pptx') => void
}

/** 上一次打开面板时登记的事件：再打开前先拿掉，不收两份 */
let listening: ListenerHandle | null = null

async function stopListening() {
  const handle = listening
  listening = null
  await Promise.resolve(handle?.remove()).catch(() => undefined)
}

/** 调外壳：失败不管（面板已经关了之类） */
function quietly(result: Promise<void> | undefined) {
  void Promise.resolve(result).catch(() => undefined)
}

/** 弹原生相册面板。外壳没有、或者弹不出来返回 false（输入框改用网页面板） */
export async function openGallerySheet({ room, lang, onPicked, onRound, onCreate }: Options): Promise<boolean> {
  const shell = native
  if (!shell?.openGallerySheet || !hasGallerySheet()) return false
  await stopListening()
  // 0.6.0 起外壳自己上传大文件：上限 2 GB；旧外壳要把文件读进网页内存，100 MB
  const byShell = await shellCanUpload()
  const limit = byShell ? MAX_FILE_BYTES : MAX_GALLERY_BYTES
  let reading = false
  let closed = false
  const handle = await shell.addListener('gallerySheet', (event) => {
    if (event.action === 'closed') {
      closed = true
      // 正在读的时候关了面板：读完照样放进输入框，再拿掉事件
      if (!reading && listening === handle) void stopListening()
      return
    }
    if (event.action === 'create') return onCreate?.(event.kind)
    if (reading || event.action !== 'send') return
    reading = true
    void readAll(event.items, event.preview ?? null, room, limit, byShell, onPicked, onRound).finally(() => {
      reading = false
      if (closed && listening === handle) void stopListening()
    })
  })
  listening = handle
  try {
    await shell.openGallerySheet({
      room: Math.max(0, room),
      maxFileBytes: limit,
      maxVideoBytes: limit,
      bigVideoTypes: [],
      lang: lang.startsWith('en') ? 'en' : 'zh',
      preview: true,
      roundNotes: !!onRound,
      newFiles: !!onCreate,
    })
    return true
  } catch {
    if (listening === handle) await stopListening()
    return false
  }
}

/** 把选好的一项项读成 File（大的交给外壳上传，不读），进度报给面板；读完关面板再交给输入框 */
async function readAll(items: GalleryItem[], previewId: string | null, room: number, limit: number, byShell: boolean,
  onPicked: Options['onPicked'], onRound?: Options['onRound']) {
  // 原生相机录的视频消息（一次只有一个，480×480 几 MB）：读好直接发，不进输入框
  const round = items.find((item) => item.round)
  if (round && onRound) {
    try {
      const file = await readGalleryItem(round, () => undefined)
      quietly(native?.gallerySheetDone?.({}))
      onRound(file, round.durationMs ?? 0)
    } catch {
      quietly(native?.gallerySheetDone?.({ error: 'read_failed' }))
    }
    return
  }
  const fits = items.filter((item) => item.size <= limit)
  const tooLarge = fits.length < items.length ? limit : null
  const picked = fits.slice(0, Math.max(0, room))
  const byShellItem = (item: GalleryItem) => byShell && item.size > SINGLE_REQUEST_MAX
  const total = picked.filter((item) => !byShellItem(item)).reduce((n, item) => n + item.size, 0) || 1
  let before = 0
  let shown = -1
  const report = (done: number) => {
    // 只在百分数变了时告诉外壳，不每一段都过一次桥
    const percent = Math.floor(((before + done) / total) * 100)
    if (percent === shown) return
    shown = percent
    quietly(native?.gallerySheetProgress?.({ fraction: percent / 100 }))
  }
  try {
    const files: (File | ShellFile)[] = []
    for (const item of picked) {
      if (byShellItem(item)) {
        files.push({ shell: 'gallery', id: item.id, name: item.name, size: item.size, type: item.type })
        continue
      }
      files.push(await readGalleryItem(item, report))
      before += item.size
    }
    quietly(native?.gallerySheetDone?.({}))
    const at = previewId === null ? -1 : picked.findIndex((item) => item.id === previewId)
    onPicked(files, tooLarge, at < 0 ? null : at)
  } catch {
    quietly(native?.gallerySheetDone?.({ error: 'read_failed' }))
  }
}

export async function resetGallerySheetForTests() {
  await stopListening()
}
