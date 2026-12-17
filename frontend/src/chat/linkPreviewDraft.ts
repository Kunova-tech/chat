import { useEffect, useState } from 'react'
import { fetchLinkPreview } from '../api/conversations'
import type { LinkPreview } from '../api/types'
import { findLinks } from './links'

/** 和服务器一样，一条消息最多看前几个网址 */
const MAX_LINKS = 3
/** 打字时停一下再去问，不是每敲一个字问一次 */
const WAIT_MS = 300

/** 问过的网址（这次打开页面期间），同一个网址不重复问 */
const asked = new Map<string, Promise<LinkPreview | null>>()

function lookup(url: string): Promise<LinkPreview | null> {
  let found = asked.get(url)
  if (!found) {
    found = fetchLinkPreview(url).catch(() => {
      // 网络问题、太频繁：这次算没有，下次再问
      asked.delete(url)
      return null
    })
    asked.set(url, found)
    if (asked.size > 200) asked.delete(asked.keys().next().value!)
  }
  return found
}

/** 测试用：清掉问过的 */
export function forgetLinkPreviews() {
  asked.clear()
}

interface Found {
  key: string
  preview: LinkPreview | null
  loading: boolean
}

/**
 * 输入框里的链接预览：正文里有网址就去问服务器，前几个网址里第一个拿到预览的显示在输入框上面。
 * 点 × 记下这个网址：这条发出去不带卡片（skip）。发出去后调用 reset
 */
export function useLinkPreviewDraft(text: string, active: boolean) {
  const links = active ? findLinks(text).slice(0, MAX_LINKS) : []
  const key = links.join('\n')
  const [found, setFound] = useState<Found | null>(null)
  const [dismissed, setDismissed] = useState<string | null>(null)

  useEffect(() => {
    if (!key) return
    let alive = true
    const urls = key.split('\n')
    const timer = window.setTimeout(async () => {
      setFound({ key, preview: null, loading: true })
      for (const url of urls) {
        const preview = await lookup(url)
        if (!alive) return
        if (preview) return setFound({ key, preview, loading: false })
      }
      setFound({ key, preview: null, loading: false })
    }, WAIT_MS)
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
  }, [key])

  const current = found && found.key === key ? found : null
  const preview = current?.preview ?? null
  const skip = !!preview && preview.url === dismissed
  return {
    /** 要显示的卡片；点了 × 的不显示 */
    preview: skip ? null : preview,
    loading: !!current?.loading,
    /** 点了 ×：发出去不带卡片 */
    skip,
    dismiss: () => setDismissed(preview?.url ?? null),
    reset: () => setDismissed(null),
  }
}
