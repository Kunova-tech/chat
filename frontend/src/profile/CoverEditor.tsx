import { useRef, useState, type ChangeEvent, type CSSProperties } from 'react'
import { useTranslation } from 'react-i18next'
import { useDeleteCover, useUploadCover } from '../api/account'
import type { Me } from '../api/types'
import { CameraIcon, TrashIcon } from '../ui/icons'
import { ACCEPT, MAX_BYTES, decode, uploadError } from './cropImage'

/** 封面照片导出的大小：3:1，宽 1500 */
const OUT_W = 1500
const OUT_H = 500

/** 取图片中间 3:1 的一块画成 1500×500 的 JPEG（白底，透明的 PNG 不会变黑） */
async function coverJpeg(image: ImageBitmap) {
  const canvas = document.createElement('canvas')
  canvas.width = OUT_W
  canvas.height = OUT_H
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  const ratio = OUT_W / OUT_H
  let sw = image.width
  let sh = sw / ratio
  if (sh > image.height) {
    sh = image.height
    sw = sh * ratio
  }
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, OUT_W, OUT_H)
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(image, (image.width - sw) / 2, (image.height - sh) / 2, sw, sh, 0, 0, OUT_W, OUT_H)
  return new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.88))
}

/**
 * 个人资料页上面的封面：没换过是紫色渐变，换过是自己的照片。右上角「换封面」，换过的多一个「删除封面」。
 * 选好的图片取中间 3:1 的一块，浏览器转成 1500×500 JPEG 再传（WebP 也就变成了 JPEG）
 */
export function CoverEditor({ me }: { me: Me }) {
  const { t } = useTranslation()
  const input = useRef<HTMLInputElement>(null)
  const upload = useUploadCover()
  const remove = useDeleteCover()
  const [error, setError] = useState<string | null>(null)
  const [encoding, setEncoding] = useState(false)
  const busy = encoding || upload.isPending || remove.isPending

  async function chosen(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setError(null)
    if (!ACCEPT.includes(file.type)) return setError(t('profile.avatar.wrongType'))
    if (file.size > MAX_BYTES) return setError(t('profile.avatar.tooBig'))
    setEncoding(true)
    let blob: Blob | null = null
    try {
      const image = await decode(file)
      blob = await coverJpeg(image)
      image.close()
    } catch {
      blob = null
    }
    setEncoding(false)
    if (!blob) return setError(t('profile.avatar.invalidImage'))
    upload.mutate(blob, { onError: (err) => setError(uploadError(err, t)) })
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
          {busy && !remove.isPending ? t('profile.cover.saving') : t('profile.cover.change')}
        </button>
        {me.coverUrl && (
          <button
            type="button"
            className="profile-cover-btn is-icon"
            onClick={removeCover}
            disabled={busy}
            aria-label={t('profile.cover.remove')}
            title={t('profile.cover.remove')}
          >
            <TrashIcon width={15} height={15} aria-hidden="true" />
          </button>
        )}
      </div>
      <input ref={input} type="file" accept={ACCEPT.join(',')} hidden onChange={chosen} />
      <div role="alert">{error && <div className="notice notice-error profile-cover-error">{error}</div>}</div>
    </div>
  )
}
