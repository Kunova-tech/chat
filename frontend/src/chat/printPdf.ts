// 从编辑器里打印（ADR-0039）：文档服务器把要打的内容做成 PDF，外框 deploy/office/editor.html 照 printMode 说的办。
import { isDesktopApp } from '../desktop/bridge'
import { openPdf } from '../lib/pdf'
import { isNativeApp } from '../native/bridge'

/**
 * viewer：浏览器自己会打印 PDF，外框直接交给它（字最清楚、最快）；
 * pages：桌面版、手机浏览器、Safari、Firefox 不行，把 PDF 交到这边，画成一页一页再打印；
 * download：安卓 App 里没有打印，把 PDF 存到手机上
 */
export function printMode(phone: boolean): 'viewer' | 'pages' | 'download' {
  if (isNativeApp) return 'download'
  const chromium = 'userAgentData' in navigator
  return chromium && !phone && !isDesktopApp && navigator.pdfViewerEnabled ? 'viewer' : 'pages'
}

/** 纸上每英寸多少个点。手机内存小，粗一点 */
const DPI = { desktop: 200, phone: 144 }
/** 打印窗口关了没有，有的浏览器不告诉：最多留这么久 */
const KEEP_MS = 10 * 60_000

let last: (() => void) | null = null

/** 一页一页画成图片，放进看不见的框里打印。onPage：画到第几页了。返回时打印窗口已经打开（或者关了） */
export async function printPdf(data: ArrayBuffer, phone: boolean, onPage: (n: number, total: number) => void) {
  last?.()
  const pdf = await openPdf(new Uint8Array(data))
  const urls: string[] = []
  const papers = new Map<string, string>()
  const pages: string[] = []
  const canvas = document.createElement('canvas')
  try {
    for (let n = 1; n <= pdf.numPages; n++) {
      onPage(n, pdf.numPages)
      const page = await pdf.getPage(n)
      const { width, height } = page.getViewport({ scale: 1 })
      const viewport = page.getViewport({ scale: (phone ? DPI.phone : DPI.desktop) / 72 })
      canvas.width = Math.ceil(viewport.width)
      canvas.height = Math.ceil(viewport.height)
      await page.render({ canvas, viewport }).promise
      page.cleanup()
      const picture = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', 0.94))
      if (!picture) throw new Error('print page')
      urls.push(URL.createObjectURL(picture))
      // 横的、竖的混在一起时每页用自己的纸
      const size = `${width.toFixed(1)}pt ${height.toFixed(1)}pt`
      if (!papers.has(size)) papers.set(size, `p${papers.size}`)
      pages.push(`<div style="page:${papers.get(size)}"><img alt="" src="${urls.at(-1)}"></div>`)
    }
  } catch (e) {
    urls.forEach((u) => URL.revokeObjectURL(u))
    throw e
  } finally {
    canvas.width = 0
    canvas.height = 0
    void pdf.destroy()
  }
  const frame = document.createElement('iframe')
  frame.className = 'print-frame'
  frame.setAttribute('aria-hidden', 'true')
  frame.tabIndex = -1
  const clear = () => {
    window.clearTimeout(timer)
    frame.remove()
    urls.forEach((u) => URL.revokeObjectURL(u))
    last = null
  }
  const timer = window.setTimeout(clear, KEEP_MS)
  last = clear
  frame.srcdoc = `<!doctype html><style>
${[...papers].map(([size, name]) => `@page ${name}{size:${size};margin:0}`).join('\n')}
@page{margin:0}
html,body{margin:0}
div{break-after:page;break-inside:avoid;height:100vh;display:flex;align-items:center;justify-content:center;overflow:hidden}
div:last-child{break-after:auto}
img{display:block;max-width:100%;max-height:100%}
</style>${pages.join('')}`
  await new Promise<void>((done) => {
    frame.onload = () => done()
    document.body.append(frame)
  })
  const w = frame.contentWindow!
  await Promise.all([...w.document.images].map((i) => i.decode().catch(() => undefined)))
  w.focus()
  w.print()
}
