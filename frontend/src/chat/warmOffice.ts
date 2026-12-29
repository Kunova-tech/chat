// 提前下载在线编辑器（ADR-0039）：程序和常用字体有十几 MB，等点了「编辑」才下载，网慢时第一次要等十秒以上。
// 电脑上打开聊天室以后在后台慢慢下好；打开一个能编辑的文件时，把那一种的马上下。都下过了就只是从本机缓存里过一遍
import { useEffect } from 'react'
import { api } from '../api/client'
import i18n from '../i18n'

/** deploy/office/preload.html 改了就加一 */
const PAGE = '/web-apps/apps/api/documents/chat/preload.html?v=1'
const STAMP = 'chat:office-warm'
/** 隔这么久再来一次：编辑器升级了、浏览器把缓存清了 */
const AGAIN = 3 * 24 * 3600_000
/** 刚打开先让聊天自己的东西下完 */
const LATER = 15_000

type Kind = 'cell' | 'word' | 'slide' | 'pdf'
const KINDS: Record<string, Kind> = { xlsx: 'cell', docx: 'word', pptx: 'slide', pdf: 'pdf' }
const done = new Set<string>()
let site: Promise<string | null> | null = null

async function warm(kinds: Kind[], phone: boolean, fast: boolean): Promise<boolean> {
  const missing = kinds.filter((k) => !done.has(`${k}:${phone}`))
  if (missing.length === 0) return true
  missing.forEach((k) => done.add(`${k}:${phone}`))
  site ??= api<{ url: string | null }>('/api/editor').then((r) => r.url)
  const url = await site.catch(() => {
    site = null
    return null
  })
  const ok = !!url && await new Promise<boolean>((finish) => {
    const frame = document.createElement('iframe')
    frame.hidden = true
    frame.setAttribute('aria-hidden', 'true')
    frame.tabIndex = -1
    frame.src = `${url}${PAGE}#kinds=${missing.join(',')}&lang=${i18n.language.startsWith('en') ? 'en' : 'zh'}&phone=${phone ? 1 : 0}&fast=${fast ? 1 : 0}`
    const end = (ok: boolean) => {
      window.clearTimeout(timer)
      window.removeEventListener('message', listen)
      frame.remove()
      finish(ok)
    }
    const listen = (e: MessageEvent) => {
      const data = e.data as { type?: string; value?: boolean } | null
      if (e.source === frame.contentWindow && data?.type === 'office:warmed') end(data.value === true)
    }
    const timer = window.setTimeout(() => end(false), 5 * 60_000)
    window.addEventListener('message', listen)
    document.body.append(frame)
  })
  if (!ok) missing.forEach((k) => done.delete(`${k}:${phone}`))
  return ok
}

/** 用户开了省流量：不在后台下载 */
const saving = () => (navigator as { connection?: { saveData?: boolean } }).connection?.saveData === true

/** 打开了一个能编辑的文件：这一种的编辑器先下起来 */
export function useWarmOffice(fileName: string, phone: boolean, on: boolean) {
  useEffect(() => {
    const kind = KINDS[/\.([a-z]+)$/i.exec(fileName)?.[1].toLowerCase() ?? '']
    if (on && kind && !saving()) void warm([kind], phone, true)
  }, [fileName, phone, on])
}

/** 电脑上打开聊天室：在后台下好 Excel、Word、PPT 的（PDF 的用得少，打开 PDF 时再下）。手机上不做，免得用流量 */
export function useWarmOfficeLater(on: boolean) {
  useEffect(() => {
    if (!on || saving()) return
    const timer = window.setTimeout(() => {
      if (Date.now() - Number(localStorage.getItem(STAMP) ?? 0) < AGAIN) return
      void warm(['cell', 'word', 'slide'], false, false).then((ok) => ok && localStorage.setItem(STAMP, String(Date.now())))
    }, LATER)
    return () => window.clearTimeout(timer)
  }, [on])
}
