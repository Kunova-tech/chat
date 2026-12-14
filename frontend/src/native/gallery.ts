// 安卓 App 相册面板用的：缩略图（缓存起来，同时最多问外壳几个）、把选好的原文件按段读回来拼成 File
import { native, type GalleryItem } from './bridge'
import { nativeInfo } from './nativeInfo'

export const CHUNK = 512 * 1024
/** 缩略图边长：格子大概 120 CSS 像素，手机 2–3 倍屏 */
export const THUMB_SIZE = 320
/** 同时向外壳要几张缩略图：太多会把外壳的线程堆满，前面的反而出来得慢 */
const PARALLEL = 4

/** 有没有相册面板要的那几个接口（新外壳才有） */
export function hasGallery() {
  return !!(native?.listGallery && native.galleryThumbnail && native.readGalleryFile && native.galleryAccess && native.requestGalleryAccess)
}

/**
 * 按段读，拼成一份。readChunk 读到头给空串。
 * readToEnd：读过 size 也接着读，直到空串。刚截的图，相册（MediaStore）里记的大小可能还是写到一半时的，
 * 按它停会少读一截，图片解不开，服务器就把它当普通文件（聊天里显示成文件卡片）。
 * 只有外壳说 offset 是好的（getInfo 的 readOffsets，0.8.0 起）才这样：旧外壳把 offset 当成 0，永远读不到空串，
 * 相册面板停在「正在准备 100%」。旧外壳还是读到 size 就停（输入框也不让旧外壳用相册面板，见 Composer 的 onPlus）
 */
export async function readInChunks(
  readChunk: (offset: number) => Promise<{ base64: string }>,
  size: number,
  onProgress?: (done: number) => void,
  readToEnd = false,
): Promise<Uint8Array[]> {
  const parts: Uint8Array[] = []
  for (let offset = 0; ; ) {
    const { base64 } = await readChunk(offset)
    if (!base64) break
    const bytes = Uint8Array.from(atob(base64), (ch) => ch.charCodeAt(0))
    parts.push(bytes)
    offset += bytes.length
    onProgress?.(Math.min(offset, size))
    if (!readToEnd && offset >= size) break
  }
  return parts
}

/** 把相册里一项读成 File */
export async function readGalleryItem(item: GalleryItem, onProgress?: (done: number) => void): Promise<File> {
  const read = native?.readGalleryFile
  if (!read) throw new Error('no gallery')
  const toEnd = (await nativeInfo())?.readOffsets === true
  const parts = await readInChunks((offset) => read({ id: item.id, offset, length: CHUNK }), item.size, onProgress, toEnd)
  return new File(parts as BlobPart[], item.name, { type: item.type })
}

// 缩略图：data: 地址按 id 存着（重新打开面板马上就有）。太多了从最早的删
const thumbs = new Map<string, Promise<string | null>>()
const MAX_THUMBS = 600
let running = 0
const waiting: (() => void)[] = []

async function slot<T>(work: () => Promise<T>): Promise<T> {
  if (running >= PARALLEL) await new Promise<void>((resolve) => waiting.push(resolve))
  running++
  try {
    return await work()
  } finally {
    running--
    waiting.shift()?.()
  }
}

/** 一项的缩略图（data: 地址）；拿不到是 null */
export function galleryThumbnail(id: string): Promise<string | null> {
  const known = thumbs.get(id)
  if (known) return known
  const get = native?.galleryThumbnail
  const loading = get
    ? slot(() => get({ id, size: THUMB_SIZE }))
      .then(({ base64 }) => (base64 ? `data:image/jpeg;base64,${base64}` : null))
      .catch(() => null)
    : Promise.resolve(null)
  thumbs.set(id, loading)
  if (thumbs.size > MAX_THUMBS) thumbs.delete(thumbs.keys().next().value as string)
  // 没拿到的不记着，下次再试
  void loading.then((url) => {
    if (url === null) thumbs.delete(id)
  })
  return loading
}

export function resetGalleryForTests() {
  thumbs.clear()
  running = 0
  waiting.length = 0
}

/** 视频时长：1:05、12:30、1:02:03 */
export function formatDuration(ms: number) {
  const total = Math.round(ms / 1000)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = String(total % 60).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`
}
