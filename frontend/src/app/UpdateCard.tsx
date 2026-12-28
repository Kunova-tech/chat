import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useCallStore } from '../calls/callStore'
import { desktop } from '../desktop/bridge'
import { useShellUpdate } from '../desktop/shellUpdate'
import { isBusy, useAppUpdate } from '../lib/appUpdate'
import { Button } from '../ui/Button'

/** 点了重启，这么久还没退出就当没成，让人能再点 */
const RESTART_WAIT_MS = 20_000

/**
 * 电脑上头像旁边的更新卡片。两种：
 * - 安装包更新（只有桌面版）：重启并更新。0.6.2 及更早的 Windows 外壳网页叫不动它重启，但它自己会在后台下载，
 *   所以教人从托盘更新，安装包只留个小链接；Mac 只能下载
 * - 小更新（网页代码换了新的）：刷新一下
 * 两种都有时只说安装包那个，重启后网页也一起是新的。通话、来电时不出来，免得误点断线
 */
export function UpdateCard() {
  const { t } = useTranslation()
  const { update, later } = useShellUpdate()
  const pageReady = useAppUpdate((s) => s.ready)
  const inCall = useCallStore((s) => !!(s.current || s.incoming || s.accepting))
  const [pageLater, setPageLater] = useState(false)
  const [busy, setBusy] = useState(false)
  const [downloading, setDownloading] = useState(false)
  const [restarting, setRestarting] = useState(false)

  useEffect(() => {
    if (!restarting) return
    const timer = setTimeout(() => setRestarting(false), RESTART_WAIT_MS)
    return () => clearTimeout(timer)
  }, [restarting])

  if (inCall) return null
  // 正在录音、上传：先不断它，在卡片上说一声
  const unlessBusy = (go: () => void) => () => {
    const wait = isBusy()
    setBusy(wait)
    if (!wait) go()
  }
  const card = (title: string, hint: string, actions: ReactNode) => (
    <section className="update-card" role="status" aria-label={t('updateCard.label')}>
      <p className="update-card-title">{title}</p>
      <p className="update-card-hint">{busy ? t('updateCard.busy') : hint}</p>
      <div className="update-card-actions">{actions}</div>
    </section>
  )

  if (update?.kind === 'restart') {
    const restart = unlessBusy(() => {
      setRestarting(true)
      desktop?.installUpdate?.()
    })
    return card(
      t('updateCard.ready', { version: update.version }),
      t('updateCard.readyHint'),
      <>
        <Button size="small" busy={restarting} onClick={restart}>
          {t(restarting ? 'updateCard.restarting' : 'updateCard.restart')}
        </Button>
        {!restarting && (
          <Button size="small" variant="quiet" onClick={later}>
            {t('updateCard.later')}
          </Button>
        )}
      </>,
    )
  }
  if (update?.kind === 'download') {
    const { version, download } = update
    const mac = download.platform === 'mac'
    if (downloading) {
      return card(
        t('updateCard.downloading', { version }),
        t(mac ? 'updateCard.downloadingHintMac' : 'updateCard.downloadingHint'),
        <Button size="small" variant="quiet" onClick={later}>
          {t('updateCard.gotIt')}
        </Button>,
      )
    }
    return card(
      t('updateCard.available', { version }),
      t(mac ? 'updateCard.availableHintMac' : 'updateCard.availableHint'),
      <>
        {!mac && (
          <Button size="small" onClick={later}>
            {t('updateCard.gotIt')}
          </Button>
        )}
        <a className={`btn btn-small ${mac ? 'btn-primary' : 'btn-text'}`} href={download.url} download onClick={() => setDownloading(true)}>
          {t(mac ? 'updateCard.download' : 'updateCard.downloadInstead')}
        </a>
        {mac && (
          <Button size="small" variant="quiet" onClick={later}>
            {t('updateCard.later')}
          </Button>
        )}
      </>,
    )
  }
  if (!pageReady || pageLater) return null
  return card(
    t('updateCard.small'),
    t('updateCard.smallHint'),
    <>
      <Button size="small" onClick={unlessBusy(() => window.location.reload())}>
        {t('app.updateNow')}
      </Button>
      <Button size="small" variant="quiet" onClick={() => setPageLater(true)}>
        {t('updateCard.later')}
      </Button>
    </>,
  )
}
