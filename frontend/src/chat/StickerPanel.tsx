import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import {
  deleteStickers,
  MAX_FAVORITES,
  MAX_STICKERS,
  refreshStickers,
  reorderStickers,
  setPackHidden,
  updateCompanyPack,
  useMyStickers,
} from '../api/stickers'
import type { StickerInfo } from '../api/types'
import { useBackClose } from '../native/backStack'
import { Button } from '../ui/Button'
import { BuildingIcon, CheckIcon, ClockIcon, EyeOffIcon, MoreIcon, PencilIcon, PlusIcon, RepeatIcon, SettingsIcon, StarIcon, TrashIcon, UsersIcon } from '../ui/icons'
import { useRecentStickers } from './recentStickers'
import { STICKER_ACCEPT, moveTo, moveToFront } from './stickerImage'
import { AudienceDialog, CompanyPacksDialog, DeletePackDialog, PackIcon, PackNameDialog } from './StickerPackDialogs'
import { stickerError } from './stickerText'
import { useStickerUploads, type PendingSticker } from './stickerUploads'
import { stickerView, warmSticker } from './stickerView'

const RECENT = 'recent'
const NONE: ReadonlySet<string> = new Set()
const FAVORITES = 'favorites'

/**
 * 输入框上方的贴纸面板（ADR-0032）：上面一排是「最近用过」「收藏」和公司贴纸包（图标是包里第一张），点一下贴纸就发出去。
 * 收藏的第一格是「＋」：一次选很多张图，直接加进去（不裁、不选包）。「整理」在面板里多选删除、移到最前，电脑上还能拖动排序。
 * 公司包大家都有；贴纸编辑和管理员在包里也有「＋」和「整理」，能新建（先是草稿）、改名、发布、删除。
 * 不想看的公司包可以隐藏，在齿轮里重新显示。Esc 或点面板外面关掉。
 * 面板里尽量多放贴纸（像微信、Telegram）：包名是网格上面一行小字，跟着贴纸一起滚；
 * 整理、隐藏、谁能用、改名、删除、发布都收在包名右边的 ⋯ 里，点开才出来
 */
export function StickerPanel({ onPick, onClose, footer }: {
  onPick: (sticker: StickerInfo) => void
  onClose: () => void
  /** 手机上面板最下面的「表情 | 贴纸」切换 */
  footer?: ReactNode
}) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const mine = useMyStickers()
  const recent = useRecentStickers((s) => s.list)
  const forget = useRecentStickers((s) => s.forget)
  const pending = useStickerUploads((s) => s.pending)
  const upload = useStickerUploads((s) => s.add)
  const [tab, setTab] = useState<string | null>(null)
  // 整理、选中、拖动后的本地顺序都记着是哪个标签、哪一份数据的：换标签、数据刷新后自然作废
  const [editingTab, setEditingTab] = useState<string | null>(null)
  const [picked, setPicked] = useState<{ tab: string; ids: ReadonlySet<string> }>({ tab: '', ids: NONE })
  // 拖动排序时先在本地换好顺序，服务器回来前不跳回去
  const [dragged, setDragged] = useState<{ tab: string; base: unknown; ids: string[] } | null>(null)
  const [dragging, setDragging] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [dialog, setDialog] = useState<'new' | 'rename' | 'delete' | 'packs' | 'audience' | null>(null)
  // 包名右边 ⋯ 展开的那一排工具：记着是哪个标签的，换标签自然收起
  const [toolsTab, setToolsTab] = useState<string | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  // 安卓返回键先关面板
  useBackClose(true, onClose, ref)

  const data = mine.data
  const canEdit = data?.canEdit ?? false
  // 面板里的公司包：发布了没隐藏的；编辑还看得到草稿
  const packs = (data?.company ?? []).filter((p) => (p.published && !p.hidden) || (canEdit && !p.published))
  const favorites = data?.favorites ?? []
  // 没选过：有最近用过的就看最近，不然看收藏；选的包没了也退回来
  const current = tab === RECENT || tab === FAVORITES || packs.some((p) => p.id === tab) ? (tab as string)
    : recent.length > 0 ? RECENT : FAVORITES
  const pack = packs.find((p) => p.id === current)
  const editing = editingTab === current
  const setEditing = (on: boolean) => setEditingTab(on ? current : null)
  const tools = toolsTab === current && !editing
  const selected = editing && picked.tab === current ? picked.ids : NONE
  const setSelected = (ids: ReadonlySet<string>) => setPicked({ tab: current, ids })
  const order = dragged && dragged.tab === current && dragged.base === data ? dragged.ids : null
  const setOrder = (ids: string[]) => setDragged({ tab: current, base: data, ids })
  const stickers: StickerInfo[] = current === RECENT ? recent : current === FAVORITES ? favorites : (pack?.stickers ?? [])
  const editable = current === FAVORITES || (pack !== undefined && canEdit)
  const packId = current === FAVORITES ? favorites[0]?.packId : pack?.id
  const full = current === FAVORITES ? favorites.length >= MAX_FAVORITES : stickers.length >= MAX_STICKERS
  const shown = order ? order.map((id) => stickers.find((s) => s.id === id)).filter((s): s is StickerInfo => !!s) : stickers
  const waiting = current === FAVORITES
    ? pending.filter((p) => p.target === 'favorites').reverse()
    : pending.filter((p) => p.target === pack?.id)

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      // 弹窗开着时 Esc 归弹窗
      if (e.key === 'Escape' && !ref.current?.querySelector('dialog[open]')) {
        e.preventDefault()
        onClose()
      }
    }
    const down = (e: PointerEvent) => {
      const target = e.target as Element | null
      // 点贴纸按钮、表情按钮自己（开 / 关、换面板）交给按钮处理；手机上只有表情按钮，它也管贴纸面板
      // 点发送（框里还有字）也不关，和表情面板一样
      if (ref.current?.contains(target) || target?.closest?.('.composer-sticker, .composer-emoji, .composer-send:not(.composer-mic)')) return
      onClose()
    }
    document.addEventListener('keydown', key)
    document.addEventListener('pointerdown', down)
    return () => {
      document.removeEventListener('keydown', key)
      document.removeEventListener('pointerdown', down)
    }
  }, [onClose])

  async function run(work: () => Promise<unknown>, done?: string) {
    setBusy(true)
    setNote(null)
    try {
      await work()
      if (done) setNote(done)
      await refreshStickers(client)
      return true
    } catch (e) {
      setNote(stickerError(e, t))
      await refreshStickers(client)
      return false
    } finally {
      setBusy(false)
    }
  }

  function pick(files: FileList | null) {
    if (!files || files.length === 0) return
    setNote(null)
    upload(client, current === FAVORITES ? 'favorites' : (pack?.id ?? 'favorites'), [...files])
  }

  function toggle(id: string) {
    const next = new Set(selected)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setSelected(next)
  }

  async function saveOrder(ids: string[]) {
    if (!packId) return
    setOrder(ids)
    await run(() => reorderStickers(packId, ids))
  }

  async function removeSelected() {
    if (!packId || selected.size === 0) return
    const ids = [...selected]
    if (await run(() => deleteStickers(packId, ids), t('stickers.deleted', { count: ids.length }))) {
      forget(ids)
      setSelected(new Set())
      setEditing(false)
    }
  }

  const hasTools = (editable && stickers.length > 0) || !!pack
  const title = current === RECENT ? t('stickers.recent') : current === FAVORITES ? t('stickers.favorites') : (pack?.name ?? '')
  return (
    <div className="sticker-panel" ref={ref} role="dialog" aria-label={t('stickers.panel')}>
      <div className="sticker-tabs" role="tablist" aria-label={t('stickers.panel')}>
        <Tab selected={current === RECENT} label={t('stickers.recent')} onSelect={() => setTab(RECENT)}>
          <ClockIcon />
        </Tab>
        <Tab selected={current === FAVORITES} label={t('stickers.favorites')} onSelect={() => setTab(FAVORITES)}>
          <StarIcon />
        </Tab>
        {packs.map((p) => (
          <Tab key={p.id} selected={current === p.id} label={p.published ? p.name : t('stickers.draftName', { name: p.name })}
            onSelect={() => setTab(p.id)} draft={!p.published}>
            <PackIcon pack={p} />
          </Tab>
        ))}
        <span className="sticker-tabs-gap" />
        {canEdit && (
          <button type="button" className="sticker-tab" title={t('stickers.newPack')} aria-label={t('stickers.newPack')} onClick={() => setDialog('new')}>
            <PlusIcon />
          </button>
        )}
        {(canEdit || (data?.company.length ?? 0) > 0) && (
          <button type="button" className="sticker-tab" title={t('stickers.companyPacks')} aria-label={t('stickers.companyPacks')}
            onClick={() => setDialog('packs')}>
            <SettingsIcon />
          </button>
        )}
      </div>
      <div className="sticker-body">
      <div className="sticker-head">
        <span className="sticker-head-title">
          {pack && <BuildingIcon width={13} height={13} aria-hidden="true" />}
          <span className="sticker-head-name" title={title}>{title}</span>
          {current !== RECENT && <span className="sticker-head-count">{t('stickers.count', { count: stickers.length })}</span>}
          {pack && !pack.published && <span className="sticker-draft">{t('stickers.draft')}</span>}
        </span>
        {editing ? (
          <Button size="small" variant="primary" onClick={() => {
            setEditing(false)
            setSelected(new Set())
          }}>
            {t('stickers.done')}
          </Button>
        ) : hasTools && (
          <button type="button" className={`icon-button icon-button-small sticker-more${tools ? ' is-on' : ''}`}
            aria-label={t('stickers.more')} title={t('stickers.more')} aria-expanded={tools}
            onClick={() => setToolsTab(tools ? null : current)}>
            <MoreIcon />
          </button>
        )}
      </div>
      {tools && (
        // 点 ⋯ 才出来的一排：整理；公司包能隐藏；贴纸编辑还有谁能用、改名、删除，草稿时有「发布」
        <div className="sticker-manage">
          {editable && stickers.length > 0 && (
            <Button size="small" variant="quiet" onClick={() => {
              setEditing(true)
              setSelected(new Set())
            }}>
              {t('stickers.organize')}
            </Button>
          )}
          {pack && canEdit && (
            <button type="button" className={`sticker-audience-pill${pack.everyone ? '' : ' is-some'}`}
              aria-label={t('stickers.audienceNow', { who: pack.everyone ? t('stickers.audienceAll') : t('stickers.someOnly') })}
              title={t('stickers.audience')} onClick={() => setDialog('audience')}>
              <UsersIcon width={14} height={14} aria-hidden="true" />
              {pack.everyone ? t('stickers.audienceAll') : t('stickers.someOnly')}
            </button>
          )}
          {pack && canEdit && <HeadIcon label={t('stickers.rename')} onClick={() => setDialog('rename')}><PencilIcon /></HeadIcon>}
          {pack && canEdit && <HeadIcon label={t('stickers.deletePack')} onClick={() => setDialog('delete')}><TrashIcon /></HeadIcon>}
          {pack && pack.published && (
            <HeadIcon label={t('stickers.hidePack')}
              onClick={() => void run(() => setPackHidden(pack.id, true), t('stickers.hiddenNote', { name: pack.name }))}>
              <EyeOffIcon />
            </HeadIcon>
          )}
          <span className="sticker-tabs-gap" />
          {pack && canEdit && !pack.published && (
            <Button size="small" busy={busy} onClick={() => void run(() => updateCompanyPack(pack.id, { published: true }), t('stickers.publishedNote'))}>
              {t('stickers.publish')}
            </Button>
          )}
        </div>
      )}
      <div className={`sticker-grid${editing ? ' is-editing' : ''}`} role="tabpanel" aria-label={title}>
        {editable && !editing && (
          <button type="button" className="sticker-cell sticker-add" disabled={full}
            title={full ? t(current === FAVORITES ? 'stickers.favoritesFull' : 'stickers.packFull') : t('stickers.add')}
            aria-label={t('stickers.add')} onClick={() => picker.current?.click()}>
            <PlusIcon />
          </button>
        )}
        {current === FAVORITES && waiting.map((p) => <PendingCell key={p.key} item={p} />)}
        {shown.length === 0 && waiting.length === 0 ? (
          <p className="sticker-empty">
            {mine.isLoading ? t('common.loading')
              : current === RECENT ? t('stickers.emptyRecent')
                : current === FAVORITES ? t('stickers.emptyFavorites') : t('stickers.emptyPack')}
          </p>
        ) : (
          shown.map((s) => {
            const label = s.emoji ? t('stickers.stickerWith', { emoji: s.emoji }) : t('stickers.sticker')
            const chosen = selected.has(s.id)
            return (
              <button
                key={s.id}
                type="button"
                className={`sticker-cell${chosen ? ' is-selected' : ''}${dragging === s.id ? ' is-dragging' : ''}`}
                title={s.emoji ?? undefined}
                aria-label={label}
                aria-pressed={editing ? chosen : undefined}
                draggable={editing}
                onPointerDown={editing ? undefined : () => warmSticker(s.url)}
                onDragStart={(e) => {
                  setDragging(s.id)
                  e.dataTransfer.effectAllowed = 'move'
                }}
                onDragOver={(e) => {
                  if (!dragging || dragging === s.id) return
                  e.preventDefault()
                  setOrder(moveTo(shown.map((x) => x.id), dragging, s.id))
                }}
                onDrop={(e) => e.preventDefault()}
                onDragEnd={() => {
                  setDragging(null)
                  if (order && order.join() !== stickers.map((x) => x.id).join()) void saveOrder(order)
                }}
                onClick={() => {
                  if (editing) return toggle(s.id)
                  // 发了以后面板还开着：记住这个标签，别因为「最近用过」有了东西就跳过去
                  setTab(current)
                  onPick(s)
                }}
              >
                <img src={stickerView(s.url, 'panel')} alt="" loading="lazy" decoding="async" draggable={false} />
                {editing && (
                  <span className="sticker-check" aria-hidden="true">
                    {chosen && <CheckIcon width={12} height={12} />}
                  </span>
                )}
              </button>
            )
          })
        )}
        {current !== FAVORITES && waiting.map((p) => <PendingCell key={p.key} item={p} />)}
      </div>
      </div>
      {editing && (
        <div className="sticker-bar">
          <span className="sticker-bar-count">{t('stickers.selected', { count: selected.size })}</span>
          <Button size="small" variant="quiet" disabled={selected.size === 0 || busy}
            onClick={() => void saveOrder(moveToFront(shown.map((s) => s.id), selected)).then(() => setSelected(new Set()))}>
            {t('stickers.toFront')}
          </Button>
          <Button size="small" variant="danger" busy={busy} disabled={selected.size === 0} onClick={() => void removeSelected()}>
            {t('stickers.delete')}
          </Button>
        </div>
      )}
      {note && (
        <p className="sticker-note" role="status">
          {note}
        </p>
      )}
      <input
        ref={picker}
        type="file"
        accept={STICKER_ACCEPT.join(',')}
        multiple
        hidden
        aria-label={t('stickers.add')}
        onChange={(e) => {
          pick(e.target.files)
          e.target.value = ''
        }}
      />
      {footer}
      {(dialog === 'new' || dialog === 'rename') && <PackNameDialog
        open
        pack={dialog === 'rename' ? pack : undefined}
        onClose={() => setDialog(null)}
        onDone={(created) => {
          setDialog(null)
          if (created) setTab(created)
        }}
      />}
      <DeletePackDialog open={dialog === 'delete'} pack={pack} onClose={() => setDialog(null)}
        onDeleted={(ids) => {
          forget(ids)
          setDialog(null)
          setTab(FAVORITES)
        }} />
      {dialog === 'audience' && pack && <AudienceDialog open pack={pack} onClose={() => setDialog(null)} />}
      <CompanyPacksDialog open={dialog === 'packs'} packs={data?.company ?? []} canEdit={canEdit} onClose={() => setDialog(null)} />
    </div>
  )
}

/** 还在传、或者没传上的一张：本地预览加转圈；失败了点一下重试，旁边的叉去掉 */
function PendingCell({ item }: { item: PendingSticker }) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const retry = useStickerUploads((s) => s.retry)
  const dismiss = useStickerUploads((s) => s.dismiss)
  if (item.status === 'uploading') {
    return (
      <span className="sticker-cell is-pending" role="img" aria-label={t('stickers.uploading')}>
        <img src={item.preview} alt="" draggable={false} />
        <span className="spinner" aria-hidden="true" />
      </span>
    )
  }
  const reason = stickerError(item.error, t)
  return (
    <span className="sticker-cell is-failed" title={reason}>
      <img src={item.preview} alt="" draggable={false} />
      <button type="button" className="sticker-retry" aria-label={t('stickers.retry', { reason })} onClick={() => retry(client, item.key)}>
        <RepeatIcon width={16} height={16} />
      </button>
      <button type="button" className="sticker-dismiss" aria-label={t('stickers.dismiss')} onClick={() => dismiss(item.key)}>
        ×
      </button>
    </span>
  )
}

function HeadIcon({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" className="icon-button icon-button-small" aria-label={label} title={label} onClick={onClick}>
      {children}
    </button>
  )
}

function Tab({ selected, label, onSelect, draft, children }: {
  selected: boolean
  label: string
  onSelect: () => void
  draft?: boolean
  children: ReactNode
}) {
  return (
    <button
      type="button"
      role="tab"
      className={`sticker-tab${selected ? ' is-selected' : ''}${draft ? ' is-draft' : ''}`}
      aria-selected={selected}
      title={label}
      aria-label={label}
      onClick={onSelect}
    >
      {children}
    </button>
  )
}

