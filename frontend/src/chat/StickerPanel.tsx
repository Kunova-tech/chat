import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useMyPacks, type StickerPack } from '../api/stickers'
import type { StickerInfo } from '../api/types'
import { useBackClose } from '../native/backStack'
import { ClockIcon, PlusIcon, SettingsIcon } from '../ui/icons'
import { useRecentStickers } from './recentStickers'

const RECENT = 'recent'

/**
 * 输入框上方的贴纸面板：上面一排是「最近用过」和我面板里的每个包（图标是包里第一张），点一下贴纸就发出去。
 * 最后是「做贴纸」和「管理」。Esc 或点面板外面关掉。
 */
export function StickerPanel({ onPick, onClose, onMake, onManage, footer }: {
  onPick: (sticker: StickerInfo) => void
  onClose: () => void
  onMake: () => void
  onManage: () => void
  /** 手机上面板最下面的「表情 | 贴纸」切换 */
  footer?: ReactNode
}) {
  const { t } = useTranslation()
  const packs = useMyPacks()
  const recent = useRecentStickers((s) => s.list)
  const [tab, setTab] = useState<string | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  // 安卓返回键先关面板
  useBackClose(true, onClose, ref)
  const list = packs.data ?? []
  // 没选过：有最近用过的就看最近，不然看第一个包；选的包被删了也退回来
  const current = tab && (tab === RECENT || list.some((p) => p.id === tab)) ? tab : recent.length > 0 ? RECENT : (list[0]?.id ?? RECENT)
  const pack = list.find((p) => p.id === current)
  const stickers: StickerInfo[] = current === RECENT ? recent : (pack?.stickers ?? [])

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      }
    }
    const down = (e: PointerEvent) => {
      const target = e.target as Element | null
      // 点贴纸按钮、表情按钮自己（开 / 关、换面板）交给按钮处理；手机上只有表情按钮，它也管贴纸面板
      if (ref.current?.contains(target) || target?.closest?.('.composer-sticker, .composer-emoji')) return
      onClose()
    }
    document.addEventListener('keydown', key)
    document.addEventListener('pointerdown', down)
    return () => {
      document.removeEventListener('keydown', key)
      document.removeEventListener('pointerdown', down)
    }
  }, [onClose])

  return (
    <div className="sticker-panel" ref={ref} role="dialog" aria-label={t('stickers.panel')}>
      <div className="sticker-tabs" role="tablist" aria-label={t('stickers.panel')}>
        <Tab selected={current === RECENT} label={t('stickers.recent')} onSelect={() => setTab(RECENT)}>
          <ClockIcon />
        </Tab>
        {list.map((p) => (
          <Tab key={p.id} selected={current === p.id} label={p.name} onSelect={() => setTab(p.id)}>
            <PackIcon pack={p} />
          </Tab>
        ))}
        <span className="sticker-tabs-gap" />
        <button type="button" className="sticker-tab" title={t('stickers.create')} aria-label={t('stickers.create')} onClick={onMake}>
          <PlusIcon />
        </button>
        <button type="button" className="sticker-tab" title={t('stickers.manage')} aria-label={t('stickers.manage')} onClick={onManage}>
          <SettingsIcon />
        </button>
      </div>
      <div className="sticker-grid" role="tabpanel" aria-label={current === RECENT ? t('stickers.recent') : pack?.name}>
        {stickers.length === 0 ? (
          <p className="sticker-empty">
            {packs.isLoading ? t('common.loading') : current === RECENT && list.length === 0 ? t('stickers.empty') : t('stickers.emptyPack')}
          </p>
        ) : (
          stickers.map((s) => (
            <button
              key={s.id}
              type="button"
              className="sticker-cell"
              title={s.emoji ?? undefined}
              aria-label={s.emoji ? t('stickers.stickerWith', { emoji: s.emoji }) : t('stickers.sticker')}
              onClick={() => onPick(s)}
            >
              <img src={s.url} alt="" loading="lazy" draggable={false} />
            </button>
          ))
        )}
      </div>
      {footer}
    </div>
  )
}

function Tab({ selected, label, onSelect, children }: {
  selected: boolean
  label: string
  onSelect: () => void
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      role="tab"
      className={`sticker-tab${selected ? ' is-selected' : ''}`}
      aria-selected={selected}
      title={label}
      aria-label={label}
      onClick={onSelect}
    >
      {children}
    </button>
  )
}

/** 包的图标：第一张贴纸；空包是名字的第一个字 */
export function PackIcon({ pack }: { pack: StickerPack }) {
  const first = pack.stickers[0]
  if (first) return <img className="sticker-pack-icon" src={first.url} alt="" draggable={false} />
  return (
    <span className="sticker-pack-letter" aria-hidden="true">
      {[...pack.name][0] ?? '?'}
    </span>
  )
}
