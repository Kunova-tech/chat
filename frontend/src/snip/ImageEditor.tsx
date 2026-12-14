import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { MAX_IMAGE_BYTES } from '../api/files'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import {
  ArrowUpRightIcon, BrushIcon, CheckIcon, CloseIcon, CropIcon, MosaicIcon, RedoIcon, SquareIcon, TextIcon, UndoIcon,
} from '../ui/icons'
import { push, redo, start, undo, type History } from './history'
import { canCopyImage, copyImage, downloadFile } from './imageClipboard'
import { loadForEditing, type EditableImage } from './loadImage'
import { FONT_FAMILY, LINE_HEIGHT, drawCropShade, drawDoc, drawShape, exportDoc, pixelate } from './render'
import {
  COLORS, EMPTY_DOC, SIZES, addPoint, editedName, fontSize, isMeaningful, normalizeCrop, outputType, rectFrom,
  strokeWidth, toImagePoint, type Doc, type Point, type Rect, type Shape, type Size, type Tool,
} from './shapes'

const TOOLS: { tool: Tool; Icon: typeof CropIcon }[] = [
  { tool: 'crop', Icon: CropIcon },
  { tool: 'rect', Icon: SquareIcon },
  { tool: 'arrow', Icon: ArrowUpRightIcon },
  { tool: 'pen', Icon: BrushIcon },
  { tool: 'text', Icon: TextIcon },
  { tool: 'mosaic', Icon: MosaicIcon },
]

const COLOR_NAMES = ['red', 'yellow', 'green', 'blue', 'white', 'black'] as const

/** 正在拖的那一笔（还没放进历史） */
type Drawing = { kind: 'shape'; shape: Shape } | { kind: 'crop'; from: Point; to: Point }

interface TextDraft {
  at: Point
  value: string
  color: string
  size: number
}

/**
 * 图片标注编辑器：裁剪，画框、箭头、画笔、文字、马赛克，能撤销重做。点「完成」把画好的图交给 onDone。
 * 打开时才挂上（关掉就卸掉，下次打开从头来）。
 */
export function ImageEditor({ file, onClose, onDone, screenshot = false, onCopied }: {
  file: File
  onClose: () => void
  /** 编辑完的新文件；什么都没改就直接 onClose，不调这个（截图除外：截图没改也照样交出去） */
  onDone: (edited: File) => void
  /** 刚截的屏：标题是「截图」，先选裁剪，完成按钮是「放进输入框」 */
  screenshot?: boolean
  /** 给了就多一个「复制」（复制不了的浏览器是「下载」）：复制或下载好了调它 */
  onCopied?: (how: 'copied' | 'downloaded') => void
}) {
  const { t } = useTranslation()
  const [image, setImage] = useState<EditableImage | null>(null)
  const [problem, setProblem] = useState<'load' | 'save' | 'copy' | null>(null)
  const [tool, setTool] = useState<Tool>(screenshot ? 'crop' : 'rect')
  const [color, setColor] = useState<string>(COLORS[0])
  const [size, setSize] = useState<Size>('medium')
  const [history, setHistory] = useState<History<Doc>>(() => start(EMPTY_DOC))
  const [text, setTextState] = useState<TextDraft | null>(null)
  // 文字框的内容另存一份在 ref 里：回车写好以后文字框被拿掉时浏览器可能还会再发一次 blur，靠它避免同一段字放两次
  const textRef = useRef<TextDraft | null>(null)
  const setText = (next: TextDraft | null | ((d: TextDraft | null) => TextDraft | null)) => {
    textRef.current = typeof next === 'function' ? next(textRef.current) : next
    setTextState(textRef.current)
  }
  const [saving, setSaving] = useState(false)
  // 图在屏幕上显示的大小 ÷ 原图大小：决定线有多粗、文字框放哪
  const [scale, setScale] = useState(1)
  const view = useRef<HTMLCanvasElement>(null)
  const textBox = useRef<HTMLTextAreaElement>(null)
  // 已经放进历史的标注先画在 base 上；拖动时每一帧只要贴 base 再画正在拖的那一笔
  const base = useRef<HTMLCanvasElement | null>(null)
  const mask = useRef<HTMLCanvasElement | null>(null)
  const pixelated = useRef<HTMLCanvasElement | null>(null)
  const drawing = useRef<Drawing | null>(null)
  const frame = useRef(0)
  const doc = history.present

  useEffect(() => {
    let live = true
    loadForEditing(file)
      .then((loaded) => live && setImage(loaded))
      .catch(() => live && setProblem('load'))
    return () => {
      live = false
    }
  }, [file])

  /** 马赛克用的两张画布，第一次用到时才做 */
  const layers = useCallback(() => {
    if (!image) return { pixelated: null, mask: null }
    pixelated.current ??= pixelate(image.source, image.width, image.height)
    if (!mask.current) {
      mask.current = document.createElement('canvas')
      mask.current.width = image.width
      mask.current.height = image.height
    }
    return { pixelated: pixelated.current, mask: mask.current }
  }, [image])

  /** 把 base、正在拖的那一笔、裁剪框画到屏幕上的画布 */
  const paint = useCallback(() => {
    const ctx = view.current?.getContext('2d')
    if (!ctx || !image || !base.current) return
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.drawImage(base.current, 0, 0)
    const now = drawing.current
    if (now?.kind === 'shape') drawShape(ctx, now.shape, now.shape.kind === 'mosaic' ? layers() : { pixelated: null, mask: null })
    const crop: Rect | null = now?.kind === 'crop' ? rectFrom(now.from, now.to) : doc.crop
    if (crop) drawCropShade(ctx, crop, image.width, image.height, Math.max(1, 1.5 / scale))
  }, [image, doc.crop, layers, scale])

  // 历史变了（加了一笔、撤销、重做）：重画 base
  useLayoutEffect(() => {
    if (!image) return
    if (!base.current) {
      base.current = document.createElement('canvas')
      base.current.width = image.width
      base.current.height = image.height
    }
    const ctx = base.current.getContext('2d')
    if (!ctx) return
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, image.width, image.height)
    const mosaic = doc.shapes.some((s) => s.kind === 'mosaic')
    drawDoc(ctx, image.source, doc.shapes, mosaic ? layers() : { pixelated: null, mask: null })
    paint()
  }, [image, doc.shapes, layers, paint])

  // 记下图显示得多大（窗口大小变了、手机转屏都会变）
  useLayoutEffect(() => {
    const canvas = view.current
    if (!canvas || !image) return
    const measure = () => {
      const width = canvas.getBoundingClientRect().width
      if (width > 0) setScale(width / image.width)
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(canvas)
    return () => observer.disconnect()
  }, [image])

  useEffect(() => () => cancelAnimationFrame(frame.current), [])

  // 换了工具：提示出来两秒半再淡掉，不一直占地方
  const [hintOn, setHintOn] = useState(true)
  // 每点一次工具加一，重新计时（点的是同一个工具也算）
  const [hintTick, setHintTick] = useState(0)
  useEffect(() => {
    const timer = setTimeout(() => setHintOn(false), 2500)
    return () => clearTimeout(timer)
  }, [hintTick])

  // 新开的文字框自动聚焦
  const textOpen = text !== null
  useEffect(() => {
    if (textOpen) textBox.current?.focus()
  }, [textOpen])

  const commit = (next: Doc) => setHistory((h) => push(h, next))

  /** 文字框里的字放进图里（空的就当没写） */
  const commitText = (): Doc => {
    const draft = textRef.current
    if (!draft) return doc
    setText(null)
    const shape: Shape = { kind: 'text', color: draft.color, size: draft.size, at: draft.at, text: draft.value.replace(/\s+$/, '') }
    if (!isMeaningful(shape)) return doc
    const next = { ...doc, shapes: [...doc.shapes, shape] }
    commit(next)
    return next
  }

  const pointAt = (e: PointerEvent<HTMLCanvasElement>): Point => {
    const box = e.currentTarget.getBoundingClientRect()
    return toImagePoint(e.clientX, e.clientY, { x: box.left, y: box.top, w: box.width, h: box.height }, image!.width, image!.height)
  }

  const onPointerDown = (e: PointerEvent<HTMLCanvasElement>) => {
    if (!image || e.button !== 0) return
    e.preventDefault()
    const p = pointAt(e)
    if (text) {
      commitText()
      // 点在别处只是收起文字框，不马上再开一个
      if (tool === 'text') return
    }
    if (tool === 'text') {
      setText({ at: p, value: '', color, size: fontSize(size, scale) })
      return
    }
    e.currentTarget.setPointerCapture?.(e.pointerId)
    const width = strokeWidth(size, scale, tool)
    drawing.current =
      tool === 'crop' ? { kind: 'crop', from: p, to: p }
        : tool === 'pen' ? { kind: 'shape', shape: { kind: 'pen', color, width, points: [p] } }
          : tool === 'mosaic' ? { kind: 'shape', shape: { kind: 'mosaic', width, points: [p] } }
            : { kind: 'shape', shape: { kind: tool, color, width, from: p, to: p } }
    paint()
  }

  const onPointerMove = (e: PointerEvent<HTMLCanvasElement>) => {
    const now = drawing.current
    if (!now || !image) return
    const p = pointAt(e)
    if (now.kind === 'crop') now.to = p
    else if (now.shape.kind === 'pen' || now.shape.kind === 'mosaic') now.shape = { ...now.shape, points: addPoint(now.shape.points, p) }
    else if (now.shape.kind === 'rect' || now.shape.kind === 'arrow') now.shape = { ...now.shape, to: p }
    cancelAnimationFrame(frame.current)
    frame.current = requestAnimationFrame(paint)
  }

  const onPointerUp = () => {
    const now = drawing.current
    drawing.current = null
    cancelAnimationFrame(frame.current)
    if (!now || !image) return
    if (now.kind === 'crop') {
      const r = rectFrom(now.from, now.to)
      // 只是点了一下（没拖出框）：裁剪框不变
      if (r.w < 8 || r.h < 8) return paint()
      commit({ ...doc, crop: normalizeCrop(r, image.width, image.height) })
    } else if (isMeaningful(now.shape)) {
      commit({ ...doc, shapes: [...doc.shapes, now.shape] })
    } else {
      paint()
    }
  }

  const doUndo = () => {
    setText(null)
    setHistory(undo)
  }
  const doRedo = () => {
    setText(null)
    setHistory(redo)
  }

  // Ctrl+Z 撤销，Ctrl+Shift+Z / Ctrl+Y 重做（在文字框里打字时交给文字框自己）
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target instanceof HTMLTextAreaElement || !(e.ctrlKey || e.metaKey)) return
    const key = e.key.toLowerCase()
    if (key === 'z' && !e.shiftKey) {
      e.preventDefault()
      doUndo()
    } else if ((key === 'z' && e.shiftKey) || key === 'y') {
      e.preventDefault()
      doRedo()
    }
  }

  /** 画好、裁好的图。canJpeg：太大的 PNG 可以换成 JPEG（复制只能是 PNG） */
  const output = async (final: Doc, canJpeg: boolean): Promise<File | null> => {
    if (!image) return null
    let type = canJpeg ? outputType(file.type) : 'image/png'
    let blob = await exportDoc(image.source, image.width, image.height, final, type)
    // 太大的截图（PNG）换成 JPEG 再试一次
    if (canJpeg && blob && blob.size > MAX_IMAGE_BYTES && type === 'image/png') {
      type = 'image/jpeg'
      blob = await exportDoc(image.source, image.width, image.height, final, type)
    }
    if (!blob || (canJpeg && blob.size > MAX_IMAGE_BYTES)) return null
    return new File([blob], editedName(file.name, type), { type })
  }

  const finish = async () => {
    if (!image) return
    const final = commitText()
    const unchanged = final.crop === null && final.shapes.length === 0
    if (unchanged) return screenshot ? onDone(file) : onClose()
    setSaving(true)
    setProblem(null)
    const edited = await output(final, true)
    setSaving(false)
    if (!edited) return setProblem('save')
    onDone(edited)
  }

  const copy = async () => {
    if (!image || !onCopied) return
    const final = commitText()
    setSaving(true)
    setProblem(null)
    const png = await output(final, false)
    if (!png) {
      setSaving(false)
      return setProblem('save')
    }
    if (canCopyImage()) {
      const ok = await copyImage(png)
      setSaving(false)
      return ok ? onCopied('copied') : setProblem('copy')
    }
    downloadFile(png)
    setSaving(false)
    onCopied('downloaded')
  }

  const canUndo = history.past.length > 0
  const canRedo = history.future.length > 0
  const colorTool = tool !== 'crop' && tool !== 'mosaic'


  return (
    <Dialog open title={t(screenshot ? 'snip.screenshotTitle' : 'snip.title')} onClose={onClose} className="image-editor-dialog">
      <div className="image-editor" onKeyDown={onKeyDown}>
        <div className="image-editor-top">
          <button type="button" className="icon-button image-editor-close" aria-label={t('common.cancel')} title={t('common.cancel')} onClick={onClose}>
            <CloseIcon />
          </button>
          <span className="image-editor-tools" role="toolbar" aria-label={t('snip.tools')}>
            {TOOLS.map(({ tool: id, Icon }) => (
              <button
                key={id}
                type="button"
                className="icon-button"
                aria-pressed={tool === id}
                aria-label={t(`snip.tool.${id}`)}
                title={t(`snip.tool.${id}`)}
                onClick={() => {
                  commitText()
                  setTool(id)
                  setHintOn(true)
                  setHintTick((n) => n + 1)
                }}
              >
                <Icon />
              </button>
            ))}
            <span className="image-editor-history">
              <button type="button" className="icon-button" disabled={!canUndo} aria-label={t('snip.undo')} title={t('snip.undo')} onClick={doUndo}>
                <UndoIcon />
              </button>
              <button type="button" className="icon-button" disabled={!canRedo} aria-label={t('snip.redo')} title={t('snip.redo')} onClick={doRedo}>
                <RedoIcon />
              </button>
            </span>
          </span>
        </div>
        <div className="image-editor-stage">
          {problem === 'load' ? (
            <p className="image-editor-problem" role="alert">{t('snip.loadFailed')}</p>
          ) : !image ? (
            <p className="image-editor-problem">{t('common.loading')}</p>
          ) : (
            <div className="image-editor-canvas">
              <canvas
                ref={view}
                width={image.width}
                height={image.height}
                className={`is-${tool}`}
                role="img"
                aria-label={t('snip.canvas')}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={onPointerUp}
              />
              {text && (
                <textarea
                  ref={textBox}
                  className="image-editor-text"
                  aria-label={t('snip.textInput')}
                  placeholder={t('snip.textPlaceholder')}
                  rows={1}
                  value={text.value}
                  style={{
                    left: text.at.x * scale,
                    top: text.at.y * scale,
                    color: text.color,
                    fontSize: text.size * scale,
                    lineHeight: LINE_HEIGHT,
                    fontFamily: FONT_FAMILY,
                    width: `${Math.max(4, longestLine(text.value) + 1)}ch`,
                    height: `${(text.value.split('\n').length * LINE_HEIGHT * text.size * scale) + 4}px`,
                  }}
                  onChange={(e) => setText((d) => (d ? { ...d, value: e.target.value } : d))}
                  onBlur={() => commitText()}
                  onKeyDown={(e) => {
                    // 回车写好，Shift+回车换行，Esc 不要这段字（别让弹窗跟着关掉）
                    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault()
                      commitText()
                    } else if (e.key === 'Escape') {
                      e.preventDefault()
                      e.stopPropagation()
                      setText(null)
                    }
                  }}
                />
              )}
            </div>
          )}
          {/* 右边竖着一列：颜色在上，粗细在下（像 WhatsApp 放颜色条的地方）；裁剪时收起来，马赛克只有粗细 */}
          {tool !== 'crop' && (
            <div className="image-editor-side">
              {colorTool && (
                <span className="image-editor-group" role="group" aria-label={t('snip.color')}>
                  {COLORS.map((c, i) => (
                    <button
                      key={c}
                      type="button"
                      className="image-editor-swatch"
                      style={{ background: c }}
                      aria-pressed={color === c}
                      aria-label={t(`snip.colors.${COLOR_NAMES[i]}`)}
                      title={t(`snip.colors.${COLOR_NAMES[i]}`)}
                      onClick={() => {
                        setColor(c)
                        // 正在写字时换颜色：改这段字的颜色
                        setText((d) => (d ? { ...d, color: c } : d))
                      }}
                    />
                  ))}
                </span>
              )}
              <span className="image-editor-group" role="group" aria-label={t('snip.size')}>
                {SIZES.map((s) => (
                  <button
                    key={s}
                    type="button"
                    className={`icon-button image-editor-size is-${s}`}
                    aria-pressed={size === s}
                    aria-label={t(`snip.sizes.${s}`)}
                    title={t(`snip.sizes.${s}`)}
                    onClick={() => setSize(s)}
                  >
                    <span aria-hidden="true" />
                  </button>
                ))}
              </span>
            </div>
          )}
          {/* 提示只在换了工具时出来一下；出错的提示一直留着 */}
          <p
            className={`image-editor-hint${problem === 'save' || problem === 'copy' || hintOn ? ' is-shown' : ''}`}
            role={problem === 'save' || problem === 'copy' ? 'alert' : undefined}
          >
            {problem === 'save' ? t('snip.saveFailed') : problem === 'copy' ? t('snip.copyFailed') : t(`snip.hint.${tool}`)}
          </p>
        </div>
        <div className="image-editor-bottom">
          {onCopied && (
            <button type="button" className="image-editor-copy" disabled={!image || saving} onClick={() => void copy()}>
              {t(canCopyImage() ? 'snip.copy' : 'snip.download')}
            </button>
          )}
          <Button
            type="button"
            className="image-editor-done"
            busy={saving}
            disabled={!image}
            aria-label={t(screenshot ? 'snip.attach' : 'snip.done')}
            title={t(screenshot ? 'snip.attach' : 'snip.done')}
            onClick={() => void finish()}
          >
            <CheckIcon />
          </Button>
        </div>
      </div>
    </Dialog>
  )
}

function longestLine(value: string) {
  return Math.max(0, ...value.split('\n').map((line) => [...line].length * 1.1))
}
