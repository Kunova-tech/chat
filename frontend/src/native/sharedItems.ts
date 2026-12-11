// 从外壳取分享进来的东西。小文件按段读回来拼成 File（一次读完几十 MB 会撑爆 WebView）；
// 0.6.0 起的外壳自己上传大文件：大的不读，交 ShellFile 给输入框，由外壳从它的缓存里一块块传
import { MAX_FILE_BYTES } from '../api/files'
import { SINGLE_REQUEST_MAX } from '../api/uploads'
import { native } from './bridge'
import { CHUNK, readInChunks } from './gallery'
import { shellCanUpload, type ShellFile } from './shellUpload'

export interface Shared {
  text: string
  files: (File | ShellFile)[]
  tooLarge: string[]
  failed: string[]
  ignored: number
}

/** 页面挂两次（开发时）或者重新渲染时都用这一份，不用每次都把文件从外壳读一遍 */
let loading: Promise<Shared> | null = null

export function loadShared(): Promise<Shared> {
  loading ??= takeFromShell()
  return loading
}

/** 用完了（选好会话，或者离开分享页） */
export function clearShared() {
  loading = null
}

export const resetSharedForTests = clearShared

async function takeFromShell(): Promise<Shared> {
  const empty: Shared = { text: '', files: [], tooLarge: [], failed: [], ignored: 0 }
  if (!native?.takeSharedItems || !native.readSharedFile) return empty
  const read = native.readSharedFile
  const byShell = await shellCanUpload()
  // 外壳自己上传时上限 2 GB；旧外壳不认 maxBytes，还是 25 MB（视频 100 MB）
  const { items, tooLarge, failed = [], ignored } = await native.takeSharedItems(byShell ? { maxBytes: MAX_FILE_BYTES } : undefined)
  const texts: string[] = []
  const files: (File | ShellFile)[] = []
  for (const item of items) {
    if (item.kind === 'text') {
      texts.push(item.text)
      continue
    }
    if (byShell && item.size > SINGLE_REQUEST_MAX) {
      files.push({ shell: 'share', id: item.id, name: item.name, size: item.size, type: item.type })
      continue
    }
    const parts = await readInChunks((offset) => read({ id: item.id, offset, length: CHUNK }), item.size)
    files.push(new File(parts as BlobPart[], item.name, { type: item.type }))
  }
  return { text: texts.join('\n'), files, tooLarge, failed, ignored }
}
