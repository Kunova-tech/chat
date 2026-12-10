// 从外壳取分享进来的东西，文件按段读回来拼成 File（一次读完几十 MB 会撑爆 WebView）
import { native } from './bridge'
import { CHUNK, readInChunks } from './gallery'

export interface Shared {
  text: string
  files: File[]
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
  const { items, tooLarge, failed = [], ignored } = await native.takeSharedItems()
  const texts: string[] = []
  const files: File[] = []
  for (const item of items) {
    if (item.kind === 'text') {
      texts.push(item.text)
      continue
    }
    const parts = await readInChunks((offset) => read({ id: item.id, offset, length: CHUNK }), item.size)
    files.push(new File(parts as BlobPart[], item.name, { type: item.type }))
  }
  return { text: texts.join('\n'), files, tooLarge, failed, ignored }
}
