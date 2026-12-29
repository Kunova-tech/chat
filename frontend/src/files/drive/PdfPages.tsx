import type { PDFDocumentProxy } from 'pdfjs-dist'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiError } from '../../api/client'
import { openPdf } from '../../lib/pdf'
import { ErrorNotice } from '../../ui/ErrorNotice'
import { MinusIcon, PlusIcon } from '../../ui/icons'
import { useMediaQuery } from '../../chat/useMediaQuery'
import { usePinchZoom } from './usePinchZoom'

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
  return openPdf(new Uint8Array(await res.arrayBuffer()))
}

const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2]
const LIMITS: [number, number] = [0.5, 3]

/** 一张画布最多多少像素：放得很大时画得粗一点，手机内存不够会整页卡住（iPhone 上超过约 1600 万像素就画不出来） */
const MAX_PIXELS = 8_000_000

/** 一页：快滚到时才画，滚远了就放掉（不然页数多的文件在手机上越看越卡）。画的宽度跟着缩放，两指放大时等停下来再画 */
function Page({ pdf, number, width, shape, thumb = false }: {
  pdf: PDFDocumentProxy
  number: number
  width: number
  /** 第一页的高宽比：还没画的页先照它占位置，跳到后面的页才准 */
  shape: number
  thumb?: boolean
}) {
  const box = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [near, setNear] = useState(false)
  const [ratio, setRatio] = useState(shape)

  useEffect(() => {
    const el = box.current
    if (!el || typeof IntersectionObserver === 'undefined') {
      setNear(true)
      return
    }
    const watch = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          setNear(e.isIntersecting)
        }
      },
      { rootMargin: thumb ? '200px' : '1000px 0px' },
    )
    watch.observe(el)
    return () => watch.disconnect()
  }, [thumb])

  const drawn = useRef(false)
  useEffect(() => {
    const c = canvas.current
    if (near || !c) return
    c.width = 0
    c.height = 0
    drawn.current = false
  }, [near])

  useEffect(() => {
    if (!near) return
    let cancelled = false
    let task: { cancel: () => void } | null = null
    const draw = () => void pdf.getPage(number).then((page) => {
      if (cancelled || !canvas.current) return
      const base = page.getViewport({ scale: 1 })
      setRatio(base.height / base.width)
      const size = width * width * (base.height / base.width)
      const dpr = Math.min(window.devicePixelRatio || 1, Math.sqrt(MAX_PIXELS / size))
      const viewport = page.getViewport({ scale: (width / base.width) * dpr })
      const c = canvas.current
      c.width = Math.floor(viewport.width)
      c.height = Math.floor(viewport.height)
      const render = page.render({ canvas: c, viewport })
      task = render
      drawn.current = true
      render.promise.catch(() => undefined)
    })
    // 已经画过的先跟着拉大拉小，停下来再重画
    const timer = drawn.current ? window.setTimeout(draw, 160) : 0
    if (!drawn.current) draw()
    return () => {
      cancelled = true
      window.clearTimeout(timer)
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
 * 下面是第几页和缩放；手机上两指放大，只写第几页。
 * onPage：正在看第几页（写评论时用）；marks：每页有几条评论，页旁边标出来，点了是 onMark；
 * jump：外面要跳到哪一页（at 变了就跳一次）。
 * pane：在聊天旁边打开的（chat/FilePane.tsx），不画小图、不写第几页（外面写），标出正在看的那页，点一页就算看那页；
 * onTotal：一共几页；status：还没好、打不开时画什么（没出错是 null）
 */
export function PdfPages({ url, narrow, onPage, marks, onMark, jump, pane = false, onTotal, status }: {
  url: string
  narrow: boolean
  onPage?: (n: number) => void
  marks?: Record<number, number>
  onMark?: (n: number) => void
  jump?: { page: number; at: number } | null
  pane?: boolean
  onTotal?: (n: number) => void
  status?: (error: unknown) => ReactNode
}) {
  const { t } = useTranslation()
  /** 手指能两指放大，不用放大缩小那一条 */
  const fingers = useMediaQuery('(pointer: coarse)') && narrow
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [current, setCurrent] = useState(1)
  const [zoom, setZoom] = useState(1)
  const [shape, setShape] = useState(1.414)
  const scroller = useRef<HTMLDivElement>(null)
  const [space, setSpace] = useState(800)

  useEffect(() => {
    let cancelled = false
    let doc: PDFDocumentProxy | null = null
    // 换文件时外面用 key 换一个新的组件，这里不用清旧状态
    loadPdf(url)
      .then(async (d) => {
        doc = d
        if (cancelled) return void d.destroy()
        const first = (await d.getPage(1)).getViewport({ scale: 1 })
        if (cancelled) return
        setShape(first.height / first.width)
        setPdf(d)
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
    if (pdf) onTotal?.(pdf.numPages)
  }, [pdf, onTotal])

  // 跳过去的那页在最后、滚不到顶上时，屏幕中间可能是前一页：刚跳完的一小会儿以跳的那页为准
  const jumped = useRef(-Infinity)
  /** 最上面露着的是哪页、露到它的几分之几：宽度变了（窗口、展开、缩放）页高跟着变，照它滚回原来看的地方 */
  const anchor = useRef({ page: 1, part: 0 })
  const goTo = useCallback((n: number) => {
    const page = scroller.current?.querySelector(`[data-page="${n}"]`)
    if (!page) return
    jumped.current = performance.now()
    page.scrollIntoView({ block: 'start' })
    anchor.current = { page: n, part: 0 }
    setCurrent(n)
  }, [])
  useEffect(() => {
    if (jump && pdf) goTo(Math.min(jump.page, pdf.numPages))
  }, [jump, pdf, goTo])

  // 正在看哪一页：屏幕中间那条线落在哪页上
  const onScroll = () => {
    const el = scroller.current
    if (!el) return
    const box = el.getBoundingClientRect()
    const middle = box.top + box.height / 2
    let n = 1
    for (const page of el.querySelectorAll<HTMLElement>('[data-page]')) {
      const { top, height } = page.getBoundingClientRect()
      if (top <= box.top + 1) anchor.current = { page: Number(page.dataset.page), part: (box.top - top) / Math.max(1, height) }
      if (top > middle) break
      n = Number(page.dataset.page)
    }
    if (performance.now() - jumped.current > 400) setCurrent(n)
  }

  usePinchZoom(scroller, pdf !== null, zoom, LIMITS, setZoom)

  const fit = Math.min(820, space - (narrow ? 24 : pane ? 40 : 64))
  const width = Math.max(200, fit * zoom)
  useLayoutEffect(() => {
    const el = scroller.current
    const page = el?.querySelector(`[data-page="${anchor.current.page}"]`)
    if (!el || !page) return
    const { page: n, part } = anchor.current
    if (n === 1 && part === 0) return
    const box = page.getBoundingClientRect()
    el.scrollTop += box.top + part * box.height - el.getBoundingClientRect().top
  }, [width])

  if (status && !pdf) return <>{status(error)}</>
  if (error) {
    return (
      <div className="pdf-status">
        <ErrorNotice error={error} />
      </div>
    )
  }
  if (!pdf) return <p className="pdf-status">{t('drive.preview.loading')}</p>

  const pages = Array.from({ length: pdf.numPages }, (_, i) => i + 1)
  const smaller = ZOOMS.filter((z) => z < zoom - 0.01).at(-1)
  const larger = ZOOMS.find((z) => z > zoom + 0.01)

  return (
    <div className={`pdf-view${pane ? ' is-pane' : ''}`}>
      {!narrow && !pane && (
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
              <Page pdf={pdf} number={n} width={76} shape={shape} thumb />
              <span>{n}</span>
            </button>
          ))}
        </nav>
      )}
      <div className="pdf-scroll" ref={scroller} onScroll={onScroll} tabIndex={pane ? 0 : undefined}>
        <div>
        {pages.map((n) => (
          <div key={n} data-page={n} className={`pdf-page-wrap${pane && n === current && pages.length > 1 ? ' is-current' : ''}`}
            onClick={pane ? () => setCurrent(n) : undefined}>
            <Page pdf={pdf} number={n} width={width} shape={shape} />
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
      </div>
      {fingers ? !pane && pages.length > 1 && (
        <p className="pdf-pill" aria-label={t('drive.preview.pageOf', { n: current, total: pdf.numPages })}>{current} / {pdf.numPages}</p>
      ) : (
      <div className="pdf-bar">
        {!pane && <span>{t('drive.preview.pageOf', { n: current, total: pdf.numPages })}</span>}
        {!pane && <span className="pdf-bar-sep" />}
        <button type="button" className="pdf-zoom" aria-label={t('drive.preview.zoomOut')} disabled={!smaller} onClick={() => smaller && setZoom(smaller)}>
          <MinusIcon />
        </button>
        <span className="pdf-zoom-value">{Math.round(zoom * 100)}%</span>
        <button
          type="button"
          className="pdf-zoom"
          aria-label={t('drive.preview.zoomIn')}
          disabled={!larger}
          onClick={() => larger && setZoom(larger)}
        >
          <PlusIcon />
        </button>
      </div>
      )}
    </div>
  )
}
