import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import { ApiError } from '../api/client'
import { MAX_STICKERS, refreshStickers, saveSticker, useMyPacks } from '../api/stickers'
import type { StickerInfo } from '../api/types'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import { stickerLabel } from './stickerText'

/**
 * 点了聊天里的贴纸：大图和「添加到我的贴纸」（像微信、WhatsApp）。
 * 只收藏这一张：复制进我第一个没满的包（一个包都没有、或者都满了就新建「我的贴纸」），看不到发的人的包。
 * 我的包里已经有这张图（自己做的，或者收藏过）就显示「已在我的贴纸里」。
 */
export function StickerSaveDialog({ sticker, open, onClose }: { sticker: StickerInfo; open: boolean; onClose: () => void }) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const packs = useMyPacks()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [savedTo, setSavedTo] = useState<string | null>(null)
  const own = (packs.data ?? []).filter((p) => p.mine)
  const already = own.some((p) => p.stickers.some((s) => s.url === sticker.url))

  async function save() {
    setBusy(true)
    setError(null)
    try {
      const target = own.find((p) => p.stickers.length < MAX_STICKERS)
      const name = target?.name ?? t('stickers.defaultPackName')
      await saveSticker(sticker.id, target ? { packId: target.id } : { packName: name })
      setSavedTo(name)
      await refreshStickers(client)
    } catch (e) {
      setError(e)
    } finally {
      setBusy(false)
    }
  }

  const gone = error instanceof ApiError && error.code === 'sticker_not_found'
  return (
    <Dialog
      open={open}
      title={t('stickers.sticker')}
      onClose={onClose}
      className="sticker-pack-dialog"
      actions={
        <>
          <Button variant="quiet" onClick={onClose}>
            {t('common.close')}
          </Button>
          {already || savedTo ? (
            <Button variant="quiet" disabled>
              {t('stickers.inMine')}
            </Button>
          ) : (
            <Button busy={busy} disabled={packs.isLoading || gone} onClick={() => void save()}>
              {t('stickers.addMine')}
            </Button>
          )}
        </>
      }
    >
      <div className="sticker-pack-hero">
        <img src={sticker.url} alt={stickerLabel(sticker, t)} />
      </div>
      {savedTo && (
        <p className="field-hint" role="status">
          {t('stickers.savedTo', { pack: savedTo })}
        </p>
      )}
      {gone ? (
        <div className="notice notice-error" role="alert">
          {t('stickers.stickerGone')}
        </div>
      ) : (
        <ErrorNotice error={error} />
      )}
    </Dialog>
  )
}
