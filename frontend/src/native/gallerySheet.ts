// 安卓 App 的原生相册面板（外壳 gallery/GallerySheet.java，0.5.0 起）：打开面板、收「发送」事件、把选好的原文件按段读回来交给输入框。
// 面板在读的时候显示「正在准备 37%」，读完让它关掉。旧外壳没有这个面板，输入框用网页画的 chat/GalleryPanel
import { BIG_VIDEO_TYPES, MAX_FILE_BYTES, MAX_VIDEO_BYTES, maxBytesFor } from '../api/files'
import { native, type GalleryItem, type ListenerHandle } from './bridge'
import { readGalleryItem } from './gallery'

/** 外壳有没有原生面板要的接口（还要看 getInfo 的 gallerySheet） */
export function hasGallerySheet() {
  return !!(native?.openGallerySheet && native.readGalleryFile && native.gallerySheetDone)
}

interface Options {
  /** 还能加几个附件 */
  room: number
  lang: string
  /** 读好了：放进输入框。tooLarge 是有的太大没带上（拍的、「文件」里选的，面板不知道上限前就交过来了） */
  onPicked: (files: File[], tooLarge: boolean) => void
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
export async function openGallerySheet({ room, lang, onPicked }: Options): Promise<boolean> {
  const shell = native
  if (!shell?.openGallerySheet || !hasGallerySheet()) return false
  await stopListening()
  let reading = false
  let closed = false
  const handle = await shell.addListener('gallerySheet', (event) => {
    if (event.action === 'closed') {
      closed = true
      // 正在读的时候关了面板：读完照样放进输入框，再拿掉事件
      if (!reading && listening === handle) void stopListening()
      return
    }
    if (reading || event.action !== 'send') return
    reading = true
    void readAll(event.items, room, onPicked).finally(() => {
      reading = false
      if (closed && listening === handle) void stopListening()
    })
  })
  listening = handle
  try {
    await shell.openGallerySheet({
      room: Math.max(0, room),
      maxFileBytes: MAX_FILE_BYTES,
      maxVideoBytes: MAX_VIDEO_BYTES,
      bigVideoTypes: [...BIG_VIDEO_TYPES],
      lang: lang.startsWith('en') ? 'en' : 'zh',
    })
    return true
  } catch {
    if (listening === handle) await stopListening()
    return false
  }
}

/** 把选好的一项项读成 File，进度报给面板；读完关面板再交给输入框 */
async function readAll(items: GalleryItem[], room: number, onPicked: Options['onPicked']) {
  const fits = items.filter((item) => item.size <= maxBytesFor(item))
  const tooLarge = fits.length < items.length
  const picked = fits.slice(0, Math.max(0, room))
  const total = picked.reduce((n, item) => n + item.size, 0) || 1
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
    const files: File[] = []
    for (const item of picked) {
      files.push(await readGalleryItem(item, report))
      before += item.size
    }
    quietly(native?.gallerySheetDone?.({}))
    onPicked(files, tooLarge)
  } catch {
    quietly(native?.gallerySheetDone?.({ error: 'read_failed' }))
  }
}

export async function resetGallerySheetForTests() {
  await stopListening()
}
