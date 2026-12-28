import { useRef, useState, type ChangeEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useDeleteWallpaper, useUpdateMe, useUploadWallpaper } from '../api/account'
import { applyWallpaper, useWallpaper, useWallpaperPhoto, WALLPAPERS, wallpaperClass, wallpaperStyle, type Wallpaper } from '../lib/wallpaper'
import { ACCEPT } from '../profile/cropImage'
import { Button } from '../ui/Button'
import { CheckIcon, PlusIcon, TrashIcon } from '../ui/icons'
import { photoError, shrink, wrongFile } from './wallpaperImage'

/**
 * 设置 → 外观 →「聊天背景」：两套图案、不要图案、自己的图片。
 * 还没有图片时最后一格是「上传图片」；有了就是那张图，点一下用上，下面能换、能删。换成别的背景时图片留着
 */
export function WallpaperCards() {
  const { t } = useTranslation()
  const prefs = useUpdateMe()
  const upload = useUploadWallpaper()
  const remove = useDeleteWallpaper()
  const wallpaper = useWallpaper()
  const photo = useWallpaperPhoto()
  const input = useRef<HTMLInputElement>(null)
  const [error, setError] = useState<string | null>(null)
  const [preparing, setPreparing] = useState(false)
  const uploading = preparing || upload.isPending
  const busy = uploading || remove.isPending

  const choose = (next: Wallpaper) => {
    applyWallpaper(next)
    prefs.mutate({ wallpaper: next })
  }

  async function picked(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    const wrong = wrongFile(file, t)
    setError(wrong)
    if (wrong) return
    setPreparing(true)
    let blob: Blob
    try {
      blob = await shrink(file)
    } catch {
      setError(t('profile.avatar.invalidImage'))
      return
    } finally {
      setPreparing(false)
    }
    upload.mutate(blob, { onError: (err) => setError(photoError(err, t)) })
  }

  const removePhoto = () => {
    setError(null)
    remove.mutate(undefined, { onError: (err) => setError(photoError(err, t)) })
  }

  const options: Wallpaper[] = photo ? [...WALLPAPERS, 'photo'] : [...WALLPAPERS]
  return (
    <>
      <p className="settings-group-title" id="wallpaper-label">
        {t('appearance.wallpaper')}
      </p>
      <div className="wall-cards" role="radiogroup" aria-labelledby="wallpaper-label">
        {options.map((value) => (
          <label key={value} className={`theme-card${wallpaper === value ? ' is-current' : ''}`}>
            <input type="radio" name="wallpaper" className="visually-hidden" checked={wallpaper === value} onChange={() => choose(value)} />
            <span
              className={`wall-card-preview${wallpaperClass(value)}`}
              style={value === 'photo' && photo ? wallpaperStyle(value, { ...photo, ratio: null }) : undefined}
              aria-hidden="true"
            >
              <span className="wall-card-bubble" />
              <span className="wall-card-bubble is-mine" />
            </span>
            <span className="theme-card-name">
              {t(`appearance.wallpapers.${value}`)}
              {wallpaper === value && (
                <span className="theme-card-check" aria-hidden="true">
                  <CheckIcon width={12} height={12} />
                </span>
              )}
            </span>
          </label>
        ))}
        {!photo && (
          <button type="button" className="theme-card wall-card-add" onClick={() => input.current?.click()} disabled={busy}>
            <span className="wall-card-drop" aria-hidden="true">
              <PlusIcon width={22} height={22} />
            </span>
            <span className="theme-card-name">{uploading ? t('profile.avatar.saving') : t('appearance.photoUpload')}</span>
          </button>
        )}
      </div>
      {photo && (
        <div className="wall-photo-actions">
          <Button type="button" variant="quiet" onClick={() => input.current?.click()} disabled={busy}>
            {uploading ? t('profile.avatar.saving') : t('appearance.photoChange')}
          </Button>
          <Button type="button" variant="quiet" onClick={removePhoto} disabled={busy}>
            <TrashIcon width={15} height={15} aria-hidden="true" />
            {t('appearance.photoRemove')}
          </Button>
        </div>
      )}
      <input ref={input} type="file" accept={ACCEPT.join(',')} aria-label={t('appearance.photoUpload')} hidden onChange={(e) => void picked(e)} />
      <div role="alert">{error && <div className="notice notice-error wall-photo-error">{error}</div>}</div>
      <p className="settings-foot wall-foot">{t('appearance.wallpaperHint')}</p>
    </>
  )
}
