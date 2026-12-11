import type { PDFDocumentProxy } from 'pdfjs-dist'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiError } from '../../api/client'
import { ErrorNotice } from '../../ui/ErrorNotice'
import { MinusIcon, PlusIcon } from '../../ui/icons'

/** pdf.js 很大，打开预览时才加载 */
async function loadPdf(url: string): Promise<PDFDocumentProxy> {
  const res = await fetch(url, { credentials: 'include' })
  if (!res.ok) {
    let code = 'unknown'
    try {
      code = ((await res.json()) as { code?: string }).code ?? code
    } catch {
      // 不是 JSON 的错误页
    }
    throw new ApiError(res.status, code)
  }
  const data = new Uint8Array(await res.arrayBuffer())
  const pdfjs = await import('pdfjs-dist')
  const worker = await import('pdfjs-dist/build/pdf.worker.min.mjs?url')
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default
  return pdfjs.getDocument({ data }).promise
}

const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2]

/** 一页：快滚到时才画，画的宽度跟着缩放 */
function Page({ pdf, number, width, onVisible, thumb = false }: {
  pdf: PDFDocumentProxy
  number: number
  width: number
  onVisible?: (n: number) => void
  thumb?: boolean
}) {
  const box = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [near, setNear] = useState(false)
  const [ratio, setRatio] = useState(1.414)

  useEffect(() => {
    const el = box.current
    if (!el || typeof IntersectionObserver === 'undefined') {
      setNear(true)
      return
    }
    const watch = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) setNear(true)
          if (e.isIntersecting && e.intersectionRatio > 0.4) onVisible?.(number)
        }
      },
      { rootMargin: thumb ? '200px' : '600px 0px', threshold: [0, 0.4, 0.6] },
    )
    watch.observe(el)
    return () => watch.disconnect()
  }, [number, onVisible, thumb])

  useEffect(() => {
    if (!near) return
    let cancelled = false
    let task: { cancel: () => void } | null = null
    void pdf.getPage(number).then((page) => {
      if (cancelled || !canvas.current) return
      const base = page.getViewport({ scale: 1 })
      setRatio(base.height / base.width)
      const dpr = window.devicePixelRatio || 1
      const viewport = page.getViewport({ scale: (width / base.width) * dpr })
      const c = canvas.current
      c.width = Math.floor(viewport.width)
      c.height = Math.floor(viewport.height)
      const render = page.render({ canvas: c, viewport })
      task = render
      render.promise.catch(() => undefined)
    })
    return () => {
      cancelled = true
      task?.cancel()
    }
  }, [near, pdf, number, width])

  return (
    <div ref={box} className={thumb ? 'pdf-thumb-page' : 'pdf-page'} style={{ width, height: width * ratio }}>
      <canvas ref={canvas} style={{ width: '100%', height: '100%' }} />
    </div>
  )
}

/**
 * PDF 一页一页往下排（Word、Excel、PPT 是服务器转成的 PDF）。电脑上左边一列小图，点了跳到那一页；
 * 下面是第几页和缩放
 */
/**
 * PDF 一页页画。onPage：正在看第几页（写评论时用）；marks：每页有几条评论，页旁边标出来，点了是 onMark；
 * jump：外面要跳到哪一页（at 变了就跳一次）
 */
export function PdfPages({ url, narrow, onPage, marks, onMark, jump }: {
  url: string
  narrow: boolean
  onPage?: (n: number) => void
  marks?: Record<number, number>
  onMark?: (n: number) => void
  jump?: { page: number; at: number } | null
}) {
  const { t } = useTranslation()
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [current, setCurrent] = useState(1)
  const [zoom, setZoom] = useState(2)
  const scroller = useRef<HTMLDivElement>(null)
  const [space, setSpace] = useState(800)

  useEffect(() => {
    let cancelled = false
    let doc: PDFDocumentProxy | null = null
    // 换文件时外面用 key 换一个新的组件，这里不用清旧状态
    loadPdf(url)
      .then((d) => {
        doc = d
        if (cancelled) void d.destroy()
        else setPdf(d)
      })
      .catch((e: unknown) => !cancelled && setError(e))
    return () => {
      cancelled = true
      void doc?.destroy()
    }
  }, [url])

  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const measure = () => setSpace(el.clientWidth)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const watch = new ResizeObserver(measure)
    watch.observe(el)
    return () => watch.disconnect()
  }, [pdf])

  useEffect(() => {
    onPage?.(current)
  }, [current, onPage])

  useEffect(() => {
    if (jump && pdf) scroller.current?.querySelector(`[data-page="${jump.page}"]`)?.scrollIntoView({ block: 'start' })
  }, [jump, pdf])

  if (error) {
    return (
      <div className="pdf-status">
        <ErrorNotice error={error} />
      </div>
    )
  }
  if (!pdf) return <p className="pdf-status">{t('drive.preview.loading')}</p>

  const fit = Math.min(820, space - (narrow ? 24 : 64))
  const width = Math.max(200, fit * ZOOMS[zoom])
  const pages = Array.from({ length: pdf.numPages }, (_, i) => i + 1)
  const goTo = (n: number) => scroller.current?.querySelector(`[data-page="${n}"]`)?.scrollIntoView({ block: 'start' })

  return (
    <div className="pdf-view">
      {!narrow && (
        <nav className="pdf-thumbs" aria-label={t('drive.preview.pages')}>
          {pages.map((n) => (
            <button
              key={n}
              type="button"
              className={`pdf-thumb${n === current ? ' is-current' : ''}`}
              aria-label={t('drive.preview.page', { n })}
              aria-current={n === current ? 'page' : undefined}
              onClick={() => goTo(n)}
            >
              <Page pdf={pdf} number={n} width={76} thumb />
              <span>{n}</span>
            </button>
          ))}
        </nav>
      )}
      <div className="pdf-scroll" ref={scroller}>
        {pages.map((n) => (
          <div key={n} data-page={n} className="pdf-page-wrap">
            <Page pdf={pdf} number={n} width={width} onVisible={setCurrent} />
            {marks?.[n] ? (
              <button
                type="button"
                className="pdf-mark"
                style={{ left: `calc(50% + ${width / 2}px - 12px)` }}
                aria-label={t('drive.comments.onPageCount', { n, count: marks[n] })}
                onClick={() => onMark?.(n)}
              >
                {marks[n]}
              </button>
            ) : null}
          </div>
        ))}
      </div>
      <div className="pdf-bar">
        <span>{t('drive.preview.pageOf', { n: current, total: pdf.numPages })}</span>
        <span className="pdf-bar-sep" />
        <button type="button" className="pdf-zoom" aria-label={t('drive.preview.zoomOut')} disabled={zoom === 0} onClick={() => setZoom(zoom - 1)}>
          <MinusIcon />
        </button>
        <span className="pdf-zoom-value">{Math.round(ZOOMS[zoom] * 100)}%</span>
        <button
          type="button"
          className="pdf-zoom"
          aria-label={t('drive.preview.zoomIn')}
          disabled={zoom === ZOOMS.length - 1}
          onClick={() => setZoom(zoom + 1)}
        >
          <PlusIcon />
        </button>
      </div>
    </div>
  )
}
