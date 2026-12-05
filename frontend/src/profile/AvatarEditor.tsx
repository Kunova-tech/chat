import { useCallback, useEffect, useRef, useState, type ChangeEvent, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { useDeleteAvatar, useUploadAvatar } from '../api/account'
import { ApiError } from '../api/client'
import type { Me } from '../api/types'
import { errorMessage } from '../lib/errors'
import { Avatar } from '../ui/Avatar'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import { clampOffset, minZoom, sourceRect, type Offset } from './cropSquare'

/** 浏览器能选的图片：服务器只认 JPEG、PNG，WebP 在这里画到画布上转成 JPEG 再传 */
const ACCEPT = ['image/jpeg', 'image/png', 'image/webp']
const MAX_BYTES = 10 * 1024 * 1024
/** 裁剪框边长（页面像素）和导出的照片边长 */
const VIEW = { size: 280 }
const OUT = 512
/** 最多放大到最小缩放的 4 倍；滚轮、+/- 每次放大缩小 10%；方向键每次移 10 像素 */
const MAX_ZOOM = 4
const ZOOM_STEP = 1.1
const MOVE_STEP = 10

interface Crop {
  bitmap: ImageBitmap
  zoom: number
  offset: Offset
}

/** 按 EXIF 方向转正再解码；老浏览器不认 imageOrientation 这个选项时退回不带选项 */
async function decode(file: File): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(file, { imageOrientation: 'from-image' })
  } catch (e) {
    if (e instanceof TypeError) return createImageBitmap(file)
    throw e
  }
}

/** 把框里看到的那一块画到画布上（out × out）。先铺白底：透明的 PNG 转成 JPEG 不会变黑 */
function paint(canvas: HTMLCanvasElement, crop: Crop, out: number) {
  const ctx = canvas.getContext('2d')
  if (!ctx) return false
  const { sx, sy, sSize } = sourceRect(VIEW, crop.bitmap, crop.zoom, crop.offset)
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, out, out)
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(crop.bitmap, sx, sy, sSize, sSize, 0, 0, out, out)
  return true
}

/** 缩放到 next（限制在最小和最大之间），框中心看到的那一点不动 */
function zoomTo(crop: Crop, next: number): Crop {
  const min = minZoom(crop.bitmap, VIEW.size)
  const zoom = Math.min(Math.max(next, min), min * MAX_ZOOM)
  const k = zoom / crop.zoom
  return { ...crop, zoom, offset: clampOffset(VIEW, crop.bitmap, zoom, { x: crop.offset.x * k, y: crop.offset.y * k }) }
}

function moveBy(crop: Crop, dx: number, dy: number): Crop {
  return { ...crop, offset: clampOffset(VIEW, crop.bitmap, crop.zoom, { x: crop.offset.x + dx, y: crop.offset.y + dy }) }
}

/** 上传失败的错误码翻成文字：头像有自己的说法（10 MB，不是附件的 25 MB） */
function uploadError(error: unknown, t: TFunction) {
  if (error instanceof ApiError) {
    if (error.code === 'invalid_image') return t('profile.avatar.invalidImage')
    if (error.code === 'file_too_large' || error.status === 413) return t('profile.avatar.tooBig')
  }
  return errorMessage(error, t)
}

/**
 * 个人资料上面那张卡片：头像（点它换照片）、名字（children）、换照片和删除照片按钮。
 * 选好图片后在弹窗里拖动、缩放选一个正方形，浏览器裁成 512×512 JPEG 再上传
 */
export function AvatarEditor({ me, children }: { me: Me; children: ReactNode }) {
  const { t } = useTranslation()
  const input = useRef<HTMLInputElement>(null)
  const [pickError, setPickError] = useState<string | null>(null)
  const [crop, setCrop] = useState<Crop | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [encoding, setEncoding] = useState(false)
  const [confirmRemove, setConfirmRemove] = useState(false)
  const upload = useUploadAvatar()
  const remove = useDeleteAvatar()

  // 换了图片、关掉弹窗、离开页面时把解码好的图片放掉（大照片解码后很占内存）。
  // 不用「bitmap 变了就 close」的 effect：开发时 StrictMode 会多跑一次清理，把刚解码的图片关掉
  const decoded = useRef<ImageBitmap | null>(null)
  const release = (next: ImageBitmap | null = null) => {
    decoded.current?.close()
    decoded.current = next
  }
  useEffect(() => () => decoded.current?.close(), [])

  function pick() {
    setPickError(null)
    input.current?.click()
  }

  async function chosen(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    // 清空，下次选同一个文件也会触发
    e.target.value = ''
    if (!file) return
    if (!ACCEPT.includes(file.type)) return setPickError(t('profile.avatar.wrongType'))
    if (file.size > MAX_BYTES) return setPickError(t('profile.avatar.tooBig'))
    setPickError(null)
    try {
      const image = await decode(file)
      release(image)
      upload.reset()
      setSaveError(null)
      setCrop({ bitmap: image, zoom: minZoom(image, VIEW.size), offset: { x: 0, y: 0 } })
    } catch {
      setPickError(t('profile.avatar.invalidImage'))
    }
  }

  function closeEditor() {
    setCrop(null)
    release()
    setEncoding(false)
  }

  async function save() {
    if (!crop) return
    setSaveError(null)
    upload.reset()
    setEncoding(true)
    const canvas = document.createElement('canvas')
    canvas.width = OUT
    canvas.height = OUT
    const blob = paint(canvas, crop, OUT)
      ? await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9))
      : null
    setEncoding(false)
    if (!blob) return setSaveError(t('profile.avatar.invalidImage'))
    // 上传途中关了弹窗又选了另一张：传完不要把新弹窗也关掉
    const image = crop.bitmap
    upload.mutate(blob, { onSuccess: () => decoded.current === image && closeEditor() })
  }

  const busy = encoding || upload.isPending
  const shownError = saveError ?? (upload.error ? uploadError(upload.error, t) : null)

  return (
    <div className="profile-card">
      {/* 点头像也能换照片；给鼠标用，读屏软件和键盘用旁边的「换照片」按钮，免得同一个操作读两遍 */}
      <button type="button" className="avatar-pick" tabIndex={-1} aria-hidden="true" onClick={pick}>
        <Avatar name={me.displayName} seed={me.id} size={64} src={me.avatarUrl} />
      </button>
      <div className="profile-card-text">
        {children}
        <div className="avatar-actions">
          <Button variant="quiet" size="small" onClick={pick}>
            {me.avatarUrl ? t('profile.avatar.change') : t('profile.avatar.upload')}
          </Button>
          {me.avatarUrl && (
            <Button
              variant="quiet"
              size="small"
              onClick={() => {
                remove.reset()
                setConfirmRemove(true)
              }}
            >
              {t('profile.avatar.remove')}
            </Button>
          )}
        </div>
        <p className="field-hint">{t('profile.avatar.hint')}</p>
        <div role="alert">{pickError && <div className="notice notice-error">{pickError}</div>}</div>
      </div>
      <input
        ref={input}
        type="file"
        accept={ACCEPT.join(',')}
        aria-label={t('profile.avatar.pick')}
        hidden
        onChange={(e) => void chosen(e)}
      />

      <Dialog
        open={crop !== null}
        title={t('profile.avatar.editTitle')}
        onClose={closeEditor}
        actions={
          <>
            <Button variant="quiet" onClick={closeEditor}>
              {t('common.cancel')}
            </Button>
            <Button busy={busy} onClick={() => void save()}>
              {busy ? t('profile.avatar.saving') : t('profile.avatar.save')}
            </Button>
          </>
        }
      >
        {crop && <CropFrame crop={crop} onChange={setCrop} />}
        {shownError && (
          <div className="notice notice-error" role="alert">
            {shownError}
          </div>
        )}
      </Dialog>

      <Dialog
        open={confirmRemove}
        title={t('profile.avatar.removeTitle')}
        onClose={() => setConfirmRemove(false)}
        actions={
          <>
            <Button variant="quiet" onClick={() => setConfirmRemove(false)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="danger"
              busy={remove.isPending}
              onClick={() => remove.mutate(undefined, { onSuccess: () => setConfirmRemove(false) })}
            >
              {t('profile.avatar.removeConfirm')}
            </Button>
          </>
        }
      >
        <p className="dialog-text">{t('profile.avatar.removeBody')}</p>
        <ErrorNotice error={remove.error} />
      </Dialog>
    </div>
  )
}

/** 裁剪框：拖动移动，滑块、滚轮缩放；键盘方向键移动、+ / - 缩放。圆形遮罩是头像最后的样子 */
function CropFrame({ crop, onChange }: { crop: Crop; onChange: (update: (crop: Crop | null) => Crop | null) => void }) {
  const { t } = useTranslation()
  const canvas = useRef<HTMLCanvasElement>(null)
  const drag = useRef<{ id: number; x: number; y: number } | null>(null)
  // 高分屏上画得更清楚；最多 2 倍，再大没意义
  const scale = Math.min(2, Math.max(1, window.devicePixelRatio || 1))
  const pixels = Math.round(VIEW.size * scale)
  const min = minZoom(crop.bitmap, VIEW.size)

  useEffect(() => {
    if (canvas.current) paint(canvas.current, crop, pixels)
  }, [crop, pixels])

  const update = (fn: (c: Crop) => Crop) => onChange((c) => (c ? fn(c) : c))

  // 滚轮要拦下页面滚动，React 的 onWheel 是被动监听拦不住，只能自己加
  const frame = useCallback(
    (el: HTMLDivElement | null) => {
      if (!el) return
      const wheel = (e: WheelEvent) => {
        e.preventDefault()
        onChange((c) => (c ? zoomTo(c, e.deltaY < 0 ? c.zoom * ZOOM_STEP : c.zoom / ZOOM_STEP) : c))
      }
      el.addEventListener('wheel', wheel, { passive: false })
      return () => el.removeEventListener('wheel', wheel)
    },
    [onChange],
  )

  function down(e: PointerEvent<HTMLDivElement>) {
    e.currentTarget.setPointerCapture?.(e.pointerId)
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY }
  }

  function move(e: PointerEvent<HTMLDivElement>) {
    const last = drag.current
    if (!last || last.id !== e.pointerId) return
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY }
    update((c) => moveBy(c, e.clientX - last.x, e.clientY - last.y))
  }

  function up(e: PointerEvent<HTMLDivElement>) {
    if (drag.current?.id === e.pointerId) drag.current = null
  }

  function key(e: KeyboardEvent<HTMLDivElement>) {
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [-MOVE_STEP, 0],
      ArrowRight: [MOVE_STEP, 0],
      ArrowUp: [0, -MOVE_STEP],
      ArrowDown: [0, MOVE_STEP],
    }
    const step = moves[e.key]
    if (step) update((c) => moveBy(c, step[0], step[1]))
    else if (e.key === '+' || e.key === '=') update((c) => zoomTo(c, c.zoom * ZOOM_STEP))
    else if (e.key === '-' || e.key === '_') update((c) => zoomTo(c, c.zoom / ZOOM_STEP))
    else return
    e.preventDefault()
  }

  return (
    <div className="avatar-crop">
      <div
        ref={frame}
        className="avatar-crop-frame"
        style={{ width: VIEW.size, height: VIEW.size }}
        role="application"
        tabIndex={0}
        aria-label={t('profile.avatar.frame')}
        aria-describedby="avatar-crop-hint"
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onKeyDown={key}
      >
        <canvas ref={canvas} width={pixels} height={pixels} />
        <span className="avatar-crop-mask" aria-hidden="true" />
      </div>
      <p id="avatar-crop-hint" className="field-hint">
        {t('profile.avatar.editHint')}
      </p>
      <label className="avatar-crop-zoom">
        <span className="field-label">{t('profile.avatar.zoom')}</span>
        <input
          type="range"
          min={min}
          max={min * MAX_ZOOM}
          step={min / 100}
          value={crop.zoom}
          onChange={(e) => update((c) => zoomTo(c, Number(e.target.value)))}
        />
      </label>
    </div>
  )
}
