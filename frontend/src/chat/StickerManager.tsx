import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import {
  deletePack,
  deleteSticker,
  refreshStickers,
  removePack,
  renamePack,
  reorderMyPacks,
  reorderStickers,
  useMyPacks,
  type StickerPack,
} from '../api/stickers'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import { TextField } from '../ui/Field'
import { ArrowDownIcon, ArrowUpIcon, ChevronDownIcon, ChevronRightIcon, CloseIcon, PencilIcon, TrashIcon } from '../ui/icons'
import { useRecentStickers } from './recentStickers'
import { swap } from './stickerImage'
import { PackIcon } from './StickerPanel'

/**
 * 我的贴纸：面板里的包，可以调顺序；自己做的包能改名、删包、删贴纸、调贴纸顺序，别人的包只能从面板里移除。
 * 用上下箭头按钮排序（键盘、读屏、手机都好用）。
 */
export function StickerManager({ open, onClose, onMake }: { open: boolean; onClose: () => void; onMake: () => void }) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const packs = useMyPacks()
  const forget = useRecentStickers((s) => s.forget)
  const [expanded, setExpanded] = useState<string | null>(null)
  const [renaming, setRenaming] = useState<StickerPack | null>(null)
  const [name, setName] = useState('')
  const [deleting, setDeleting] = useState<StickerPack | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const list = packs.data ?? []

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true)
    setError(null)
    try {
      await action()
      await refreshStickers(client)
      return true
    } catch (e) {
      setError(e)
      return false
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <Dialog
        open={open}
        title={t('stickers.managerTitle')}
        onClose={onClose}
        className="sticker-manager"
        actions={
          <>
            <Button variant="quiet" onClick={onMake}>
              {t('stickers.create')}
            </Button>
            <Button onClick={onClose}>{t('common.close')}</Button>
          </>
        }
      >
        <ErrorNotice error={error} />
        {list.length === 0 ? (
          <p className="field-hint">{packs.isLoading ? t('common.loading') : t('stickers.managerEmpty')}</p>
        ) : (
          <ul className="sticker-manager-list">
            {list.map((p, i) => (
              <li key={p.id} className="sticker-manager-pack">
                <div className="sticker-manager-row">
                  <button
                    type="button"
                    className="sticker-manager-toggle"
                    aria-expanded={expanded === p.id}
                    onClick={() => setExpanded(expanded === p.id ? null : p.id)}
                  >
                    {expanded === p.id ? <ChevronDownIcon /> : <ChevronRightIcon />}
                    <span className="sticker-manager-icon">
                      <PackIcon pack={p} />
                    </span>
                    <span className="sticker-manager-text">
                      <span className="sticker-manager-name name-clip">{p.name}</span>
                      <span className="sticker-manager-meta">
                        {p.mine ? `${t('stickers.packMine')} · ` : ''}
                        {t('stickers.count', { count: p.stickers.length })}
                      </span>
                    </span>
                  </button>
                  <span className="sticker-manager-actions">
                    <IconButton label={t('stickers.moveUp')} disabled={busy || i === 0}
                      onClick={() => void run(() => reorderMyPacks(swap(list, i, -1).map((x) => x.id)))}>
                      <ArrowUpIcon />
                    </IconButton>
                    <IconButton label={t('stickers.moveDown')} disabled={busy || i === list.length - 1}
                      onClick={() => void run(() => reorderMyPacks(swap(list, i, 1).map((x) => x.id)))}>
                      <ArrowDownIcon />
                    </IconButton>
                    {p.mine ? (
                      <>
                        <IconButton label={t('stickers.rename')} disabled={busy} onClick={() => {
                          setName(p.name)
                          setRenaming(p)
                        }}>
                          <PencilIcon />
                        </IconButton>
                        <IconButton label={t('stickers.deletePack')} disabled={busy} onClick={() => setDeleting(p)}>
                          <TrashIcon />
                        </IconButton>
                      </>
                    ) : (
                      <IconButton label={t('stickers.removePack')} disabled={busy} onClick={() => void run(() => removePack(p.id))}>
                        <CloseIcon />
                      </IconButton>
                    )}
                  </span>
                </div>
                {expanded === p.id && (
                  <ul className="sticker-manager-stickers" aria-label={p.name}>
                    {p.stickers.length === 0 && <li className="field-hint">{t('stickers.emptyPack')}</li>}
                    {p.stickers.map((s, j) => (
                      <li key={s.id} className="sticker-manager-sticker">
                        <img src={s.url} alt={s.emoji ?? ''} title={s.emoji ?? undefined} loading="lazy" />
                        {p.mine && (
                          <span className="sticker-manager-sticker-actions">
                            <IconButton label={t('stickers.moveUp')} disabled={busy || j === 0}
                              onClick={() => void run(() => reorderStickers(p.id, swap(p.stickers, j, -1).map((x) => x.id)))}>
                              <ArrowUpIcon width={14} height={14} />
                            </IconButton>
                            <IconButton label={t('stickers.moveDown')} disabled={busy || j === p.stickers.length - 1}
                              onClick={() => void run(() => reorderStickers(p.id, swap(p.stickers, j, 1).map((x) => x.id)))}>
                              <ArrowDownIcon width={14} height={14} />
                            </IconButton>
                            <IconButton label={t('stickers.deleteSticker')} disabled={busy}
                              onClick={() => void run(async () => {
                                await deleteSticker(s.id)
                                forget([s.id])
                              })}>
                              <TrashIcon width={14} height={14} />
                            </IconButton>
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        )}
      </Dialog>
      <Dialog
        open={renaming !== null}
        title={t('stickers.renameTitle')}
        onClose={() => setRenaming(null)}
        actions={
          <>
            <Button variant="quiet" onClick={() => setRenaming(null)}>
              {t('common.cancel')}
            </Button>
            <Button busy={busy} disabled={name.trim() === ''}
              onClick={async () => {
                if (renaming && (await run(() => renamePack(renaming.id, name.trim())))) setRenaming(null)
              }}>
              {t('chat.save')}
            </Button>
          </>
        }
      >
        <TextField label={t('stickers.packName')} value={name} maxLength={64} onChange={(e) => setName(e.target.value)} />
      </Dialog>
      <Dialog
        open={deleting !== null}
        title={t('stickers.deletePackTitle')}
        onClose={() => setDeleting(null)}
        actions={
          <>
            <Button variant="quiet" onClick={() => setDeleting(null)}>
              {t('common.cancel')}
            </Button>
            <Button variant="danger" busy={busy}
              onClick={async () => {
                const pack = deleting
                if (!pack) return
                if (await run(() => deletePack(pack.id))) {
                  forget(pack.stickers.map((s) => s.id))
                  setDeleting(null)
                }
              }}>
              {t('stickers.deletePack')}
            </Button>
          </>
        }
      >
        <p className="dialog-text">{t('stickers.deletePackBody', { name: deleting?.name ?? '' })}</p>
      </Dialog>
    </>
  )
}

function IconButton({ label, onClick, disabled, children }: {
  label: string
  onClick: () => void
  disabled?: boolean
  children: React.ReactNode
}) {
  return (
    <button type="button" className="icon-button icon-button-small" aria-label={label} title={label} disabled={disabled} onClick={onClick}>
      {children}
    </button>
  )
}
