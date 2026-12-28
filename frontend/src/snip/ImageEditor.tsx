import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { MAX_IMAGE_BYTES } from '../api/files'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { paneStyle, type PaneBounds } from '../chat/chatPane'
import { CheckIcon, CloseIcon, FlipIcon, RedoIcon, RotateLeftIcon, UndoIcon } from '../ui/icons'
import {
  RATIOS, dragCrop, drawCrop, fitRatio, flipView, fromView, ratioValue, rectFromView, rectToView, rotateLeft, toView, turnRatio,
  viewMatrix, viewSize, type Handle, type Ratio,
} from './crop'
import { push, redo, start, undo, type History } from './history'
import { boundsOf, gripsOf, hitGrip, hitShape, inside, isMovable, moveShape, stretchShape, type Movable } from './move'
import { TOOLS } from './tools'
import { canCopyImage, copyImage, downloadFile } from './imageClipboard'
import { loadForEditing, type EditableImage } from './loadImage'
import { FONT_FAMILY, LINE_HEIGHT, drawDoc, drawShape, exportDoc, pixelate, textSize } from './render'
import {
  COLORS, EMPTY_DOC, SIZES, addPoint, clampPoint, editedName, fontSize, isMeaningful, normalizeCrop, outputType,
  strokeWidth, type Doc, type Point, type Rect, type Shape, type Size, type Tool,
} from './shapes'


const COLOR_NAMES = ['red', 'yellow', 'green', 'blue', 'white', 'black'] as const

/** 正在拖的那一笔（还没放进历史） */
type Drawing = { kind: 'shape'; shape: Shape }

/** 正在拖裁剪框：handle 是拖的哪里，null 是在空白处拉新框；start 是按下时的框，from 是按下的点（都是摆好的图的坐标） */
interface CropDrag {
  handle: Handle | null
  start: Rect
  from: Point
}

/** 裁剪框上能拖的八个地方：四个角、四条边 */
const HANDLES: Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']

/** 按在一个放好的标注上：拖就挪（grip 有值是拖着改大小），没拖动就松手是点了一下 */
interface Moving {
  index: number
  shape: Movable
  grip: number | null
  from: Point
  /** 按下时在屏幕上的位置：挪过几像素才算拖，手抖不算 */
  press: { x: number; y: number }
  dragged: boolean
}

/** 按住挪过这么远（屏幕像素）才算拖 */
const DRAG_FROM = 5

interface TextDraft {
  /** 改的是第几个标注（点了一段放好的字）；新写的没有 */
  index?: number
  at: Point
  value: string
  color: string
  size: number
}

/**
 * 图片标注编辑器：裁剪（拖四角、锁比例、往左转、左右翻，像手机相册），画框、箭头、画笔、文字、马赛克，能撤销重做。
 * 点「完成」把画好的图交给 onDone。不在裁剪时只显示裁好的部分。
 * 打开时才挂上（关掉就卸掉，下次打开从头来）。
 */
export function ImageEditor({ file, onClose, onDone, screenshot = false, onCopied, initialTool, place }: {
  file: File
  onClose: () => void
  /** 编辑完的新文件；什么都没改就直接 onClose，不调这个（截图除外：截图没改也照样交出去） */
  onDone: (edited: File) => void
  /** 刚截的屏：标题是「截图」，先选裁剪，完成按钮是「放进输入框」 */
  screenshot?: boolean
  /** 给了就多一个「复制」（复制不了的浏览器是「下载」）：复制或下载好了调它 */
  onCopied?: (how: 'copied' | 'downloaded') => void
  /** 打开时先选哪个工具（发图预览顶栏上点的那个） */
  initialTool?: Tool
  /**
   * 铺在哪：'full' 整个窗口（在看大图里点编辑，像看图换成了编辑），PaneBounds 只铺聊天区域（编辑输入框里的图，颜色跟着主题）。
   * 不给是窗口中间一个框（截图）
   */
  place?: 'full' | PaneBounds
}) {
  const { t } = useTranslation()
  const [image, setImage] = useState<EditableImage | null>(null)
  const [problem, setProblem] = useState<'load' | 'save' | 'copy' | null>(null)
  const [tool, setTool] = useState<Tool>(initialTool ?? (screenshot ? 'crop' : 'rect'))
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
  // 选中的标注（刚画好的、点中的）：画出边和能拖的点。moved 是正在拖的样子，松手才进历史
  const [selected, setSelected] = useState<number | null>(null)
  const [moved, setMoved] = useState<{ index: number; shape: Movable } | null>(null)
  const moving = useRef<Moving | null>(null)
  // 手指拖正在写的文字框
  const textDrag = useRef<{ from: Point; at: Point; press: { x: number; y: number }; dragged: boolean } | null>(null)
  const [saving, setSaving] = useState(false)
  // 图在屏幕上显示的大小 ÷ 原图大小：决定线有多粗、文字框放哪
  const [scale, setScale] = useState(1)
  // 裁剪的比例（不进历史）；拖着的裁剪框（摆好的图的坐标，松手才进历史）
  const [ratio, setRatio] = useState<Ratio>('free')
  const [cropDraft, setCropDraft] = useState<Rect | null>(null)
  const cropDrag = useRef<CropDrag | null>(null)
  const view = useRef<HTMLCanvasElement>(null)
  const textBox = useRef<HTMLTextAreaElement>(null)
  // 已经放进历史的标注先画在 base 上；拖动时每一帧只要贴 base 再画正在拖的那一笔
  const base = useRef<HTMLCanvasElement | null>(null)
  const masks = useRef<Record<'base' | 'view', HTMLCanvasElement | null>>({ base: null, view: null })
  const pixelated = useRef<HTMLCanvasElement | null>(null)
  const drawing = useRef<Drawing | null>(null)
  const frame = useRef(0)
  const doc = history.present
  // 原图多大、摆好（转过、翻过）以后多大、裁剪框摆好以后在哪
  const W = image?.width ?? 1
  const H = image?.height ?? 1
  const shown = viewSize(doc, W, H)
  const whole: Rect = { x: 0, y: 0, w: shown.width, h: shown.height }
  const shownCrop = doc.crop ? rectToView(doc.crop, doc, W, H) : null
  // 画布上显示哪一块：裁剪时整张图（好往外拉），别的工具只显示裁好的部分
  const [fx, fy, fw, fh] = useMemo(() => {
    if (tool === 'crop' || !doc.crop) {
      const size = viewSize(doc, W, H)
      return [0, 0, size.width, size.height]
    }
    const r = rectToView(doc.crop, doc, W, H)
    return [r.x, r.y, r.w, r.h]
  }, [tool, doc, W, H])
  const ratioNumber = ratioValue(ratio, shown.width, shown.height)

  useEffect(() => {
    let live = true
    loadForEditing(file)
      .then((loaded) => live && setImage(loaded))
      .catch(() => live && setProblem('load'))
    return () => {
      live = false
    }
  }, [file])

  /** 马赛克用的画布，第一次用到时才做。mask 要和画上去的那张画布一样大：base 是原图大小，屏幕上的画布是显示的那块 */
  const layers = useCallback((which: 'base' | 'view', width: number, height: number) => {
    if (!image) return { pixelated: null, mask: null }
    pixelated.current ??= pixelate(image.source, image.width, image.height)
    let mask = masks.current[which]
    if (!mask || mask.width !== width || mask.height !== height) {
      mask = document.createElement('canvas')
      mask.width = width
      mask.height = height
      masks.current[which] = mask
    }
    return { pixelated: pixelated.current, mask }
  }, [image])

  /** 把 base（转好、翻好，只取显示的那块）和正在拖的那一笔画到屏幕上的画布 */
  const paint = useCallback(() => {
    const ctx = view.current?.getContext('2d')
    if (!ctx || !image || !base.current) return
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, fw, fh)
    ctx.translate(-fx, -fy)
    ctx.transform(...viewMatrix({ turn: doc.turn, flip: doc.flip }, image.width, image.height))
    ctx.drawImage(base.current, 0, 0)
    const now = drawing.current
    if (now) drawShape(ctx, now.shape, now.shape.kind === 'mosaic' ? layers('view', fw, fh) : { pixelated: null, mask: null })
  }, [image, doc.turn, doc.flip, fx, fy, fw, fh, layers])

  // 换了显示的那块（换工具、转图）：画布大小变了会被清空，重画
  useLayoutEffect(() => paint(), [paint])

  // 正在拖的、正在改的那个先从 base 上拿掉，免得原来的位置还留着一份
  const lifted = moved?.index ?? text?.index ?? null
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
    drawDoc(ctx, image.source, doc.shapes.filter((_, i) => i !== lifted), mosaic ? layers('base', image.width, image.height) : { pixelated: null, mask: null })
    paint()
  }, [image, doc.shapes, lifted, layers, paint])

  // 记下图显示得多大（窗口大小变了、手机转屏都会变）
  useLayoutEffect(() => {
    const canvas = view.current
    if (!canvas || !image) return
    const measure = () => {
      const width = canvas.getBoundingClientRect().width
      if (width > 0) setScale(width / fw)
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(canvas)
    return () => observer.disconnect()
  }, [image, fw])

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
    const old = draft.index === undefined ? undefined : doc.shapes[draft.index]
    const shape: Shape = {
      kind: 'text', color: draft.color, size: draft.size, at: draft.at, text: draft.value.replace(/\s+$/, ''),
      // 图转过、翻过：记下来，画的时候把字摆正
      // 改以前写的字：方向不变
      ...(old?.kind === 'text' ? (old.view ? { view: old.view } : {}) : doc.turn || doc.flip ? { view: { turn: doc.turn, flip: doc.flip } } : {}),
    }
    if (old?.kind === 'text') {
      // 改以前写的字：什么都没改不算一步；删光了就是不要这段
      const same = old.text === shape.text && old.color === shape.color && old.at.x === shape.at.x && old.at.y === shape.at.y
      if (same) return doc
      const kept = isMeaningful(shape)
      const next = { ...doc, shapes: kept ? doc.shapes.map((s) => (s === old ? shape : s)) : doc.shapes.filter((s) => s !== old) }
      commit(next)
      setSelected(kept ? draft.index! : null)
      return next
    }
    if (!isMeaningful(shape)) return doc
    const next = { ...doc, shapes: [...doc.shapes, shape] }
    commit(next)
    setSelected(doc.shapes.length)
    return next
  }

  /** 屏幕上的点在摆好的图上在哪（画布显示的是 frame 那一块） */
  const viewPointAt = (e: { clientX: number; clientY: number }): Point => {
    const box = view.current?.getBoundingClientRect()
    const k = box && box.width > 0 ? fw / box.width : 1
    const local = clampPoint({ x: (e.clientX - (box?.left ?? 0)) * k, y: (e.clientY - (box?.top ?? 0)) * k }, fw, fh)
    return { x: local.x + fx, y: local.y + fy }
  }
  /** 屏幕上的点在原图上在哪（标注按原图存） */
  const pointAt = (e: { clientX: number; clientY: number }): Point => fromView(viewPointAt(e), doc, W, H)

  // ---- 裁剪框：拖四角、四边、框里面，或者在框外拉新框 ----
  const cropNow = cropDraft ?? shownCrop ?? whole
  const startCrop = (e: PointerEvent<HTMLElement>, handle: Handle | null) => {
    e.preventDefault()
    e.stopPropagation()
    e.currentTarget.setPointerCapture?.(e.pointerId)
    // 还没裁过（框是整张图）：在框里按下是拉新框（截图时直接框要的那块）
    const fresh = handle === 'move' && !shownCrop
    cropDrag.current = { handle: fresh ? null : handle, start: cropNow, from: viewPointAt(e) }
  }
  const moveCrop = (e: PointerEvent<HTMLElement>) => {
    const drag = cropDrag.current
    if (!drag) return
    const p = viewPointAt(e)
    // 框最小在屏幕上 32 像素
    const min = Math.min(32 / Math.max(scale, 0.01), shown.width, shown.height)
    setCropDraft(drag.handle === null
      ? drawCrop(drag.from, p, shown.width, shown.height, ratioNumber)
      : dragCrop(drag.start, drag.handle, p.x - drag.from.x, p.y - drag.from.y, shown.width, shown.height, ratioNumber, min))
  }
  const endCrop = () => {
    const drag = cropDrag.current
    cropDrag.current = null
    const r = cropDraft
    setCropDraft(null)
    // 只是点了一下（没拖出框）：裁剪框不变
    if (!drag || !r || r.w < 8 || r.h < 8) return
    setCrop(r)
  }
  /** 裁剪框（摆好的图的坐标）放进历史；和原来一样就不放 */
  const setCrop = (r: Rect) => {
    const crop = normalizeCrop(rectFromView(r, doc, W, H), W, H)
    if (JSON.stringify(crop) !== JSON.stringify(doc.crop)) commit({ ...doc, crop })
  }
  const pickRatio = (next: Ratio) => {
    setRatio(next)
    const value = ratioValue(next, shown.width, shown.height)
    if (value) setCrop(fitRatio(value, shownCrop ?? whole, shown.width, shown.height))
  }
  const turnLeft = () => {
    commit({ ...doc, ...rotateLeft(doc) })
    setRatio(turnRatio)
  }
  const reset = () => {
    commit({ ...doc, crop: null, turn: 0, flip: false })
    setRatio('free')
  }
  const changedFrame = doc.crop !== null || doc.turn !== 0 || doc.flip

  /** 按下的地方有没有放好的标注（画笔、马赛克要能涂在上面，不找）。手指比鼠标粗，差得远一点也算 */
  const grabAt = (e: PointerEvent<HTMLCanvasElement>, p: Point): Pick<Moving, 'index' | 'shape' | 'grip'> | null => {
    if (tool !== 'rect' && tool !== 'arrow' && tool !== 'text') return null
    const finger = e.pointerType !== 'mouse'
    const reach = (screen: number) => screen / Math.max(scale, 0.01)
    const chosen = selected === null ? undefined : doc.shapes[selected]
    if (selected !== null && isMovable(chosen)) {
      const grip = hitGrip(chosen, p, reach(finger ? 22 : 10))
      if (grip !== null) return { index: selected, shape: chosen, grip }
    }
    const index = hitShape(doc.shapes, p, reach(finger ? 14 : 6), textSize)
    const hit = index === null ? undefined : doc.shapes[index]
    if (index !== null && isMovable(hit)) return { index, shape: hit, grip: null }
    // 手指按在选中的方框里面也能挪（边太细，不好按准）；鼠标按得准，框里面留着画别的
    if (finger && selected !== null && chosen?.kind === 'rect' && inside(p, boundsOf(chosen, textSize))) {
      return { index: selected, shape: chosen, grip: null }
    }
    return null
  }

  const openText = (at: Point) => {
    setSelected(null)
    setText({ at, value: '', color, size: fontSize(size, scale) })
  }

  /** 拖着放好的标注走 */
  const moveGrabbed = (e: PointerEvent<HTMLCanvasElement>, now: Moving) => {
    if (!now.dragged && Math.hypot(e.clientX - now.press.x, e.clientY - now.press.y) < DRAG_FROM) return
    now.dragged = true
    const p = pointAt(e)
    const dx = p.x - now.from.x
    const dy = p.y - now.from.y
    const shape = now.grip === null ? moveShape(now.shape, dx, dy) : stretchShape(now.shape, now.grip, dx, dy)
    drawing.current = { kind: 'shape', shape }
    setSelected(now.index)
    setMoved({ index: now.index, shape })
    cancelAnimationFrame(frame.current)
    frame.current = requestAnimationFrame(paint)
  }

  /** 松手：拖过就记一步；只点了一下，文字接着改，别的选中 */
  const dropGrabbed = (now: Moving, tapped: boolean) => {
    const shape = drawing.current?.shape
    moving.current = null
    drawing.current = null
    cancelAnimationFrame(frame.current)
    setMoved(null)
    if (now.dragged) {
      if (shape && isMeaningful(shape)) commit({ ...doc, shapes: doc.shapes.map((s, i) => (i === now.index ? shape : s)) })
    } else if (tapped && now.shape.kind === 'text') {
      setSelected(null)
      setText({ index: now.index, at: now.shape.at, value: now.shape.text, color: now.shape.color, size: now.shape.size })
    } else if (tapped && tool === 'text') {
      // 在写字：点在框、箭头上也是要在那里写
      openText(now.from)
    } else if (tapped) {
      setSelected(now.index)
    }
  }

  // 手指拖正在写的文字框：挪位置，不用先写好。鼠标在里面拖是选字，不管
  const onTextDown = (e: PointerEvent<HTMLTextAreaElement>) => {
    if (e.pointerType === 'mouse' || !text) return
    textDrag.current = { from: viewPointAt(e), at: toView(text.at, doc, W, H), press: { x: e.clientX, y: e.clientY }, dragged: false }
  }
  const onTextMove = (e: PointerEvent<HTMLTextAreaElement>) => {
    const drag = textDrag.current
    if (!drag) return
    if (!drag.dragged) {
      if (Math.hypot(e.clientX - drag.press.x, e.clientY - drag.press.y) < DRAG_FROM) return
      drag.dragged = true
      e.currentTarget.setPointerCapture?.(e.pointerId)
    }
    const p = viewPointAt(e)
    const at = fromView({ x: drag.at.x + p.x - drag.from.x, y: drag.at.y + p.y - drag.from.y }, doc, W, H)
    setText((d) => (d ? { ...d, at } : d))
  }
  const endTextDrag = () => {
    textDrag.current = null
  }

  const onPointerDown = (e: PointerEvent<HTMLCanvasElement>) => {
    if (!image || e.button !== 0 || moving.current) return
    if (tool === 'crop') return startCrop(e, null)
    e.preventDefault()
    const p = pointAt(e)
    if (text) {
      commitText()
      // 点在别处只是收起文字框，不马上再开一个
      if (tool === 'text') return
    }
    const grabbed = grabAt(e, p)
    if (grabbed) {
      e.currentTarget.setPointerCapture?.(e.pointerId)
      moving.current = { ...grabbed, from: p, press: { x: e.clientX, y: e.clientY }, dragged: false }
      return
    }
    if (tool === 'text') return openText(p)
    setSelected(null)
    e.currentTarget.setPointerCapture?.(e.pointerId)
    const width = strokeWidth(size, scale, tool)
    drawing.current =
      tool === 'pen' ? { kind: 'shape', shape: { kind: 'pen', color, width, points: [p] } }
        : tool === 'mosaic' ? { kind: 'shape', shape: { kind: 'mosaic', width, points: [p] } }
          : { kind: 'shape', shape: { kind: tool, color, width, from: p, to: p } }
    paint()
  }

  const onPointerMove = (e: PointerEvent<HTMLCanvasElement>) => {
    if (cropDrag.current) return moveCrop(e)
    if (moving.current) return moveGrabbed(e, moving.current)
    const now = drawing.current
    if (!now) {
      // 鼠标指着能挪的标注：换成挪动的样子
      if (e.pointerType === 'mouse') e.currentTarget.style.cursor = grabAt(e, pointAt(e)) ? 'move' : ''
      return
    }
    if (!image) return
    const p = pointAt(e)
    if (now.shape.kind === 'pen' || now.shape.kind === 'mosaic') now.shape = { ...now.shape, points: addPoint(now.shape.points, p) }
    else if (now.shape.kind === 'rect' || now.shape.kind === 'arrow') now.shape = { ...now.shape, to: p }
    cancelAnimationFrame(frame.current)
    frame.current = requestAnimationFrame(paint)
  }

  const onPointerUp = (e: PointerEvent<HTMLCanvasElement>) => {
    if (cropDrag.current) return endCrop()
    if (moving.current) return dropGrabbed(moving.current, e.type === 'pointerup')
    const now = drawing.current
    drawing.current = null
    cancelAnimationFrame(frame.current)
    if (!now || !image) return
    if (isMeaningful(now.shape)) {
      commit({ ...doc, shapes: [...doc.shapes, now.shape] })
      // 刚画好的先选中：马上能挪、能改大小
      if (isMovable(now.shape)) setSelected(doc.shapes.length)
    } else {
      paint()
    }
  }

  const doUndo = () => {
    setText(null)
    setSelected(null)
    setHistory(undo)
  }
  const doRedo = () => {
    setText(null)
    setSelected(null)
    setHistory(redo)
  }

  // Ctrl+Z 撤销，Ctrl+Shift+Z / Ctrl+Y 重做（在文字框里打字时交给文字框自己）
  // Ctrl+Z / Ctrl+Y 听整个窗口：点了图外面的空白处，焦点就不在编辑器里了（落到 <body>），只听编辑器自己会没反应
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement || !(e.ctrlKey || e.metaKey)) return
    const key = e.key.toLowerCase()
    if (key === 'z' && !e.shiftKey) {
      e.preventDefault()
      doUndo()
    } else if ((key === 'z' && e.shiftKey) || key === 'y') {
      e.preventDefault()
      doRedo()
    }
  }

  useEffect(() => {
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  })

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
    const unchanged = final.crop === null && final.shapes.length === 0 && final.turn === 0 && !final.flip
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
  // 正在写的字在画布上的位置（原图坐标 → 摆好的图 → 显示的那块）
  const textAt = text ? toView(text.at, doc, W, H) : null
  // 选中的标注：正在拖就跟着手走
  const chosen = selected === null || text || tool === 'crop' ? undefined : moved?.index === selected ? moved.shape : doc.shapes[selected]
  const onScreen = (p: Point) => ({ left: (p.x - fx) * scale, top: (p.y - fy) * scale })
  const chosenBox = chosen?.kind === 'text' ? rectToView(boundsOf(chosen, textSize), doc, W, H) : null

  return (
    <Dialog open title={t(screenshot ? 'snip.screenshotTitle' : 'snip.title')} onClose={onClose} keepOpen
      className={`image-editor-dialog${place === 'full' ? ' is-full' : place ? ' is-pane' : ''}`}
      style={place && place !== 'full' ? paneStyle(place) : undefined}>
      <div className="image-editor">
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
                  setSelected(null)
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
                width={fw}
                height={fh}
                className={`is-${tool}`}
                role="img"
                aria-label={t('snip.canvas')}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={onPointerUp}
              />
              {chosenBox && (
                <span className="image-editor-chosen" aria-hidden="true"
                  style={{ ...onScreen(chosenBox), width: chosenBox.w * scale, height: chosenBox.h * scale }} />
              )}
              {isMovable(chosen) && gripsOf(chosen).map((g, i) => (
                <span key={i} className="image-editor-grip" aria-hidden="true" style={onScreen(toView(g, doc, W, H))} />
              ))}
              {text && (
                <textarea
                  ref={textBox}
                  className="image-editor-text"
                  aria-label={t('snip.textInput')}
                  placeholder={t('snip.textPlaceholder')}
                  rows={1}
                  value={text.value}
                  style={{
                    left: (textAt!.x - fx) * scale,
                    top: (textAt!.y - fy) * scale,
                    color: text.color,
                    fontSize: text.size * scale,
                    lineHeight: LINE_HEIGHT,
                    fontFamily: FONT_FAMILY,
                    width: `${Math.max(4, longestLine(text.value) + 1)}ch`,
                    height: `${(text.value.split('\n').length * LINE_HEIGHT * text.size * scale) + 4}px`,
                  }}
                  onChange={(e) => setText((d) => (d ? { ...d, value: e.target.value } : d))}
                  onPointerDown={onTextDown}
                  onPointerMove={onTextMove}
                  onPointerUp={endTextDrag}
                  onPointerCancel={endTextDrag}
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
              {tool === 'crop' && (
                <div className="image-editor-crop-layer">
                  <div
                    className="image-editor-crop"
                    style={{
                      left: `${(cropNow.x / shown.width) * 100}%`,
                      top: `${(cropNow.y / shown.height) * 100}%`,
                      width: `${(cropNow.w / shown.width) * 100}%`,
                      height: `${(cropNow.h / shown.height) * 100}%`,
                    }}
                    onPointerDown={(e) => e.button === 0 && startCrop(e, 'move')}
                    onPointerMove={moveCrop}
                    onPointerUp={endCrop}
                    onPointerCancel={endCrop}
                  >
                    {HANDLES.map((h) => (
                      <span key={h} className={`image-editor-crop-handle is-${h}`} aria-hidden="true"
                        onPointerDown={(e) => e.button === 0 && startCrop(e, h)}
                        onPointerMove={moveCrop}
                        onPointerUp={endCrop}
                        onPointerCancel={endCrop} />
                    ))}
                  </div>
                </div>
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
        {/* 裁剪时下面多一排：往左转、左右翻、比例、还原（像手机相册） */}
        {tool === 'crop' && image && (
          <div className="image-editor-cropbar">
            <button type="button" className="icon-button" aria-label={t('snip.rotateLeft')} title={t('snip.rotateLeft')} onClick={turnLeft}>
              <RotateLeftIcon />
            </button>
            <button type="button" className="icon-button" aria-label={t('snip.flip')} title={t('snip.flip')}
              onClick={() => commit({ ...doc, ...flipView(doc) })}>
              <FlipIcon />
            </button>
            <span className="image-editor-ratios" role="group" aria-label={t('snip.ratio')}>
              {RATIOS.map((r) => (
                <button key={r} type="button" className="image-editor-ratio" aria-pressed={ratio === r} onClick={() => pickRatio(r)}>
                  {r === 'free' || r === 'original' ? t(`snip.ratios.${r}`) : r}
                </button>
              ))}
            </span>
            <button type="button" className="image-editor-reset" disabled={!changedFrame} onClick={reset}>
              {t('snip.reset')}
            </button>
          </div>
        )}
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
