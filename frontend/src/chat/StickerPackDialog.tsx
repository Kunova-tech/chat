import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import { ApiError } from '../api/client'
import { addPack, refreshStickers, removePack, usePack } from '../api/stickers'
import type { StickerInfo } from '../api/types'
import { usePeople } from '../api/users'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'

/**
 * 点了聊天里的贴纸：大图，下面是它所在的包（谁做的、有几张）和「添加到我的贴纸」。
 * 包被删了也照样显示这张贴纸，只是说一句包没了。
 */
export function StickerPackDialog({ sticker, open, onClose }: { sticker: StickerInfo; open: boolean; onClose: () => void }) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const pack = usePack(open ? sticker.packId : null)
  const owner = usePeople(pack.data && !pack.data.mine ? [pack.data.ownerId] : [])
  const ownerName = owner.data?.find((p) => p.id === pack.data?.ownerId)?.displayName ?? ''
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const gone = pack.error instanceof ApiError && pack.error.status === 404

  async function toggle() {
    if (!pack.data) return
    setBusy(true)
    setError(null)
    try {
      if (pack.data.added) await removePack(pack.data.id)
      else await addPack(pack.data.id)
      await refreshStickers(client)
    } catch (e) {
      setError(e)
    } finally {
      setBusy(false)
    }
  }

  const p = pack.data
  return (
    <Dialog
      open={open}
      title={p?.name ?? t('stickers.packTitle')}
      onClose={onClose}
      className="sticker-pack-dialog"
      actions={
        <>
          <Button variant="quiet" onClick={onClose}>
            {t('common.close')}
          </Button>
          {p && !p.mine && (
            <Button variant={p.added ? 'quiet' : 'primary'} busy={busy} onClick={() => void toggle()}>
              {p.added ? t('stickers.removePack') : t('stickers.addPack')}
            </Button>
          )}
        </>
      }
    >
      <div className="sticker-pack-hero">
        <img src={sticker.url} alt={sticker.emoji ? t('stickers.stickerWith', { emoji: sticker.emoji }) : t('stickers.sticker')} />
      </div>
      {gone ? (
        <p className="field-hint">{t('stickers.packGone')}</p>
      ) : p ? (
        <>
          <p className="field-hint">
            {p.mine ? t('stickers.packMine') : t('stickers.packBy', { name: ownerName })}
            {' · '}
            {t('stickers.count', { count: p.stickers.length })}
            {!p.mine && p.added && ` · ${t('stickers.added')}`}
          </p>
          <ul className="sticker-pack-strip" aria-label={p.name}>
            {p.stickers.map((s) => (
              <li key={s.id}>
                <img src={s.url} alt={s.emoji ?? ''} title={s.emoji ?? undefined} loading="lazy" />
              </li>
            ))}
          </ul>
        </>
      ) : pack.isLoading ? (
        <p className="field-hint">{t('common.loading')}</p>
      ) : (
        <ErrorNotice error={pack.error} />
      )}
      <ErrorNotice error={error} />
    </Dialog>
  )
}
