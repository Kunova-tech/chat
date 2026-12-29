import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { readReleases, useReleases, useUnreadReleases } from '../api/releases'
import { RailBadge } from '../app/RailBadge'
import { Button } from '../ui/Button'
import { ErrorNotice } from '../ui/ErrorNotice'
import { BellIcon } from '../ui/icons'
import { NoticeList } from './ReleaseNotes'

/** 电脑竖栏下面的铃铛（在退出登录上面）：点了从左下角弹出更新通知。点外面、按 Esc 收起 */
export function RailBell() {
  const { t } = useTranslation()
  const unread = useUnreadReleases()
  const button = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        ref={button}
        type="button"
        className={`rail-tile rail-bell${open ? ' is-current' : ''}`}
        data-tip={t('releases.bell')}
        aria-label={unread ? t('releases.bellUnread', { n: unread }) : t('releases.bell')}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <BellIcon />
        <RailBadge count={unread} />
      </button>
      {open && (
        <BellPanel
          button={button}
          onClose={(refocus) => {
            setOpen(false)
            if (refocus) button.current?.focus()
          }}
        />
      )}
    </>
  )
}

function BellPanel({ button, onClose }: { button: React.RefObject<HTMLButtonElement | null>; onClose: (refocus?: boolean) => void }) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const releases = useReleases()
  const unread = useUnreadReleases()
  const panel = useRef<HTMLDivElement>(null)
  const close = useRef(onClose)
  useEffect(() => {
    close.current = onClose
  }, [onClose])

  useEffect(() => {
    panel.current?.focus()
    const down = (e: PointerEvent) => {
      const target = e.target as Node
      if (!panel.current?.contains(target) && !button.current?.contains(target)) close.current()
    }
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      close.current(true)
    }
    document.addEventListener('pointerdown', down)
    // 先于会话里的 Esc（退出回复、关侧栏）接住
    document.addEventListener('keydown', key, true)
    return () => {
      document.removeEventListener('pointerdown', down)
      document.removeEventListener('keydown', key, true)
    }
  }, [button])

  // 挂在 body 上：竖栏自己的层级和裁剪不影响它
  return createPortal(
    <div ref={panel} className="bell-panel" role="dialog" aria-label={t('releases.bell')} tabIndex={-1}>
      <header className="bell-head">
        <h2>{t('releases.bell')}</h2>
        <Button variant="text" size="small" disabled={unread === 0} onClick={() => readReleases(client)}>
          {t('activity.markAllRead')}
        </Button>
      </header>
      <div className="bell-list">
        <ErrorNotice error={releases.error} />
        {releases.isPending && <p className="empty">{t('common.loading')}</p>}
        {releases.data?.length === 0 && <p className="empty">{t('releases.empty')}</p>}
        {!!releases.data?.length && <NoticeList releases={releases.data} />}
      </div>
      <footer className="bell-foot">
        <Link to="/updates" className="btn btn-quiet btn-small btn-block" onClick={() => onClose()}>
          {t('releases.all')}
        </Link>
      </footer>
    </div>,
    document.body,
  )
}
