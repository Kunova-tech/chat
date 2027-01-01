import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import { refreshStickers, saveSticker, setPackHidden, useMyStickers } from '../api/stickers'
import type { StickerInfo } from '../api/types'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { BuildingIcon } from '../ui/icons'
import { stickerError, stickerLabel } from './stickerText'
import { stickerView } from './stickerView'

/**
 * 点了聊天里的贴纸：大图和「添加到收藏」（像微信、WhatsApp，只收藏这一张，看不到发的人的收藏）。
 * 收藏里已经有这张图就显示「已在收藏里」。是公司贴纸时写上包名；我隐藏了那个包的话，能在这里重新显示。
 */
export function StickerSaveDialog({ sticker, open, onClose }: { sticker: StickerInfo; open: boolean; onClose: () => void }) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const mine = useMyStickers()
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  // 先用聊天里那份（已经下好了），原图下完再换上
  const [whole, setWhole] = useState(false)
  useEffect(() => {
    const image = new Image()
    image.onload = () => setWhole(true)
    image.src = sticker.url
    return () => {
      image.onload = null
    }
  }, [sticker.url])
  const saved = (mine.data?.favorites ?? []).some((s) => s.url === sticker.url)
  const pack = (mine.data?.company ?? []).find((p) => p.published && p.stickers.some((s) => s.id === sticker.id))

  async function run(work: () => Promise<unknown>, done: string) {
    setBusy(true)
    setError(null)
    try {
      await work()
      await refreshStickers(client)
      setNote(done)
    } catch (e) {
      setError(stickerError(e, t))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open={open}
      title={t('stickers.sticker')}
      onClose={onClose}
      className="sticker-save-dialog"
      actions={
        <>
          <Button variant="quiet" onClick={onClose}>
            {t('common.close')}
          </Button>
          {saved ? (
            <Button variant="quiet" disabled>
              {t('stickers.inFavorites')}
            </Button>
          ) : (
            <Button busy={busy} disabled={mine.isLoading} onClick={() => void run(() => saveSticker(sticker.id), t('stickers.addedNote'))}>
              {t('stickers.addFavorite')}
            </Button>
          )}
        </>
      }
    >
      <div className="sticker-save-hero">
        <img src={whole ? sticker.url : stickerView(sticker.url, 'chat')} alt={stickerLabel(sticker, t)} />
      </div>
      {pack && (
        <p className="sticker-save-pack">
          <BuildingIcon width={14} height={14} aria-hidden="true" />
          <span>{t('stickers.fromCompanyPack', { name: pack.name })}</span>
          {pack.hidden && (
            <Button size="small" variant="quiet" disabled={busy}
              onClick={() => void run(() => setPackHidden(pack.id, false), t('stickers.shownNote', { name: pack.name }))}>
              {t('stickers.showInPanel')}
            </Button>
          )}
        </p>
      )}
      {note && (
        <p className="field-hint" role="status">
          {note}
        </p>
      )}
      {error && (
        <div className="notice notice-error" role="alert">
          {error}
        </div>
      )}
    </Dialog>
  )
}
