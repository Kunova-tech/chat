import { useEffect, useRef, useState, type ChangeEvent, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useDeleteCover, useUploadCover } from '../api/account'
import type { Me } from '../api/types'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { CameraIcon, TrashIcon } from '../ui/icons'
import { ACCEPT, MAX_BYTES, decode, uploadError } from './cropImage'

/** 封面是 4:1（个人资料页上面那条也按 4:1 显示，选的是哪块显示的就是哪块）；导出 1600×400 */
const COVER_RATIO = 4
const OUT_W = 1600
const OUT_H = OUT_W / COVER_RATIO
/** 弹窗里裁剪框的宽（页面像素），窄的屏幕上跟着变窄 */
const FRAME_W = 560
const MAX_ZOOM = 4
const ZOOM_STEP = 1.1
const MOVE_STEP = 10

interface Frame {
  w: number
  h: number
}

interface CoverCrop {
  bitmap: { width: number; height: number }
  /** 1 = 刚好盖满裁剪框 */
  zoom: number
  /** 图片中心相对框中心挪了多少（框里的像素） */
  x: number
  y: number
}

/** 刚好盖满框时的缩放（图片像素 → 框像素） */
function baseScale(bitmap: CoverCrop['bitmap'], frame: Frame) {
  return Math.max(frame.w / bitmap.width, frame.h / bitmap.height)
}

/** 不让图片边露进框里 */
function clamp(crop: CoverCrop, frame: Frame): CoverCrop {
  const scale = baseScale(crop.bitmap, frame) * crop.zoom
  const maxX = Math.max(0, (crop.bitmap.width * scale - frame.w) / 2)
  const maxY = Math.max(0, (crop.bitmap.height * scale - frame.h) / 2)
  return { ...crop, x: Math.min(maxX, Math.max(-maxX, crop.x)), y: Math.min(maxY, Math.max(-maxY, crop.y)) }
}

/** 框里看到的那块对应原图的哪一块 */
function coverSource(crop: CoverCrop, frame: Frame) {
  const scale = baseScale(crop.bitmap, frame) * crop.zoom
  const sw = frame.w / scale
  const sh = frame.h / scale
  return {
    sx: (crop.bitmap.width - sw) / 2 - crop.x / scale,
    sy: (crop.bitmap.height - sh) / 2 - crop.y / scale,
    sw,
    sh,
  }
}

function zoomTo(crop: CoverCrop, next: number, frame: Frame): CoverCrop {
  const zoom = Math.min(MAX_ZOOM, Math.max(1, next))
  const k = zoom / crop.zoom
  return clamp({ ...crop, zoom, x: crop.x * k, y: crop.y * k }, frame)
}

/** 画框里看到的那块（out 宽 × out/4 高），白底：透明的 PNG 不会变黑 */
function paint(canvas: HTMLCanvasElement, image: ImageBitmap, crop: CoverCrop, frame: Frame, w: number, h: number) {
  const ctx = canvas.getContext('2d')
  if (!ctx) return false
  const { sx, sy, sw, sh } = coverSource(crop, frame)
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, w, h)
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(image, sx, sy, sw, sh, 0, 0, w, h)
  return true
}

/**
 * 个人资料页上面的封面：没换过是紫色渐变，换过是自己的照片。右上角「换封面」，换过的多一个「删除封面」。
 * 选好图片后在弹窗里拖动、缩放选一块 4:1 的，浏览器导出 1600×400 JPEG 再传（WebP 也就变成了 JPEG）
 */
export function CoverEditor({ me }: { me: Me }) {
  const { t } = useTranslation()
  const input = useRef<HTMLInputElement>(null)
  const upload = useUploadCover()
  const remove = useDeleteCover()
  const [error, setError] = useState<string | null>(null)
  const [image, setImage] = useState<ImageBitmap | null>(null)
  const [crop, setCrop] = useState<CoverCrop | null>(null)
  const [frame, setFrame] = useState<Frame>({ w: FRAME_W, h: FRAME_W / COVER_RATIO })
  const [encoding, setEncoding] = useState(false)
  const busy = encoding || upload.isPending

  async function chosen(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setError(null)
    if (!ACCEPT.includes(file.type)) return setError(t('profile.avatar.wrongType'))
    if (file.size > MAX_BYTES) return setError(t('profile.avatar.tooBig'))
    try {
      const bitmap = await decode(file)
      // 窄屏（手机）上框跟着弹窗变窄
      const w = Math.min(FRAME_W, Math.max(240, window.innerWidth - 80))
      setFrame({ w, h: w / COVER_RATIO })
      upload.reset()
      setImage(bitmap)
      setCrop({ bitmap, zoom: 1, x: 0, y: 0 })
    } catch {
      setError(t('profile.avatar.invalidImage'))
    }
  }

  function close() {
    image?.close()
    setImage(null)
    setCrop(null)
    setEncoding(false)
  }

  async function save() {
    if (!image || !crop) return
    upload.reset()
    setEncoding(true)
    const canvas = document.createElement('canvas')
    canvas.width = OUT_W
    canvas.height = OUT_H
    const blob = paint(canvas, image, crop, frame, OUT_W, OUT_H)
      ? await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.88))
      : null
    setEncoding(false)
    if (!blob) return setError(t('profile.avatar.invalidImage'))
    upload.mutate(blob, { onSuccess: close })
  }

  function removeCover() {
    setError(null)
    remove.mutate(undefined, { onError: (err) => setError(uploadError(err, t)) })
  }

  return (
    <div className="profile-cover-wrap">
      <div
        className={me.coverUrl ? 'profile-cover has-photo' : 'profile-cover'}
        style={me.coverUrl ? ({ '--cover-photo': `url("${me.coverUrl}")` } as CSSProperties) : undefined}
        aria-hidden="true"
      />
      <div className="profile-cover-actions">
        <button type="button" className="profile-cover-btn" onClick={() => input.current?.click()} disabled={busy}>
          <CameraIcon width={15} height={15} aria-hidden="true" />
          <span className="profile-cover-btn-text">{t('profile.cover.change')}</span>
        </button>
        {me.coverUrl && (
          <button
            type="button"
            className="profile-cover-btn is-icon"
            onClick={removeCover}
            disabled={remove.isPending}
            aria-label={t('profile.cover.remove')}
            title={t('profile.cover.remove')}
          >
            <TrashIcon width={15} height={15} aria-hidden="true" />
          </button>
        )}
      </div>
      <input ref={input} type="file" accept={ACCEPT.join(',')} aria-label={t('profile.cover.change')} hidden onChange={(e) => void chosen(e)} />
      <div role="alert">{error && <div className="notice notice-error profile-cover-error">{error}</div>}</div>

      <Dialog
        open={crop !== null}
        title={t('profile.cover.editTitle')}
        onClose={close}
        wide
        actions={
          <>
            <Button variant="quiet" onClick={close}>
              {t('common.cancel')}
            </Button>
            <Button busy={busy} onClick={() => void save()}>
              {busy ? t('profile.cover.saving') : t('profile.avatar.save')}
            </Button>
          </>
        }
      >
        {image && crop && <CoverFrame image={image} crop={crop} frame={frame} onChange={setCrop} />}
        {upload.error && (
          <div className="notice notice-error" role="alert">
            {uploadError(upload.error, t)}
          </div>
        )}
      </Dialog>
    </div>
  )
}

/** 裁剪框：拖动移动，滑块、滚轮缩放；方向键移动、+ / - 缩放 */
function CoverFrame({
  image,
  crop,
  frame,
  onChange,
}: {
  image: ImageBitmap
  crop: CoverCrop
  frame: Frame
  onChange: (crop: CoverCrop) => void
}) {
  const { t } = useTranslation()
  const canvas = useRef<HTMLCanvasElement>(null)
  const drag = useRef<{ id: number; x: number; y: number; start: CoverCrop } | null>(null)
  const latest = useRef(crop)
  useEffect(() => {
    latest.current = crop
  }, [crop])

  useEffect(() => {
    const el = canvas.current
    if (!el) return
    const dpr = window.devicePixelRatio || 1
    el.width = Math.round(frame.w * dpr)
    el.height = Math.round(frame.h * dpr)
    paint(el, image, crop, frame, el.width, el.height)
  }, [image, crop, frame])

  // 滚轮缩放要 passive: false 才能挡住页面滚动
  useEffect(() => {
    const el = canvas.current
    if (!el) return
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      const c = latest.current
      onChange(zoomTo(c, e.deltaY < 0 ? c.zoom * ZOOM_STEP : c.zoom / ZOOM_STEP, frame))
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [frame, onChange])

  function down(e: PointerEvent<HTMLCanvasElement>) {
    e.currentTarget.setPointerCapture?.(e.pointerId)
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, start: crop }
  }

  function move(e: PointerEvent<HTMLCanvasElement>) {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    onChange(clamp({ ...d.start, x: d.start.x + e.clientX - d.x, y: d.start.y + e.clientY - d.y }, frame))
  }

  function key(e: KeyboardEvent<HTMLCanvasElement>) {
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [-MOVE_STEP, 0],
      ArrowRight: [MOVE_STEP, 0],
      ArrowUp: [0, -MOVE_STEP],
      ArrowDown: [0, MOVE_STEP],
    }
    if (moves[e.key]) {
      e.preventDefault()
      const [dx, dy] = moves[e.key]
      onChange(clamp({ ...crop, x: crop.x + dx, y: crop.y + dy }, frame))
    } else if (e.key === '+' || e.key === '=') {
      e.preventDefault()
      onChange(zoomTo(crop, crop.zoom * ZOOM_STEP, frame))
    } else if (e.key === '-') {
      e.preventDefault()
      onChange(zoomTo(crop, crop.zoom / ZOOM_STEP, frame))
    }
  }

  return (
    <div className="cover-crop">
      <canvas
        ref={canvas}
        className="cover-crop-frame"
        style={{ width: frame.w, height: frame.h }}
        tabIndex={0}
        role="img"
        aria-label={t('profile.cover.frameLabel')}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
        onKeyDown={key}
      />
      <p className="field-hint">{t('profile.cover.hint')}</p>
      <label className="cover-crop-zoom">
        <span>{t('profile.avatar.zoom')}</span>
        <input
          type="range"
          min={1}
          max={MAX_ZOOM}
          step={0.01}
          value={crop.zoom}
          onChange={(e) => onChange(zoomTo(crop, Number(e.target.value), frame))}
        />
      </label>
    </div>
  )
}
