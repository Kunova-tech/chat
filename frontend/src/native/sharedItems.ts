// 从外壳取分享进来的东西，文件按段读回来拼成 File（一次读完几十 MB 会撑爆 WebView）
import { native } from './bridge'

export interface Shared {
  text: string
  files: File[]
  tooLarge: string[]
  failed: string[]
  ignored: number
}

const CHUNK = 512 * 1024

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
    const parts: BlobPart[] = []
    for (let offset = 0; ; ) {
      const { base64 } = await read({ id: item.id, offset, length: CHUNK })
      if (!base64) break
      const bytes = Uint8Array.from(atob(base64), (ch) => ch.charCodeAt(0))
      parts.push(bytes)
      offset += bytes.length
      if (offset >= item.size) break
    }
    files.push(new File(parts, item.name, { type: item.type }))
  }
  return { text: texts.join('\n'), files, tooLarge, failed, ignored }
}
