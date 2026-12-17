import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { BellIcon, CloseIcon, ShareIcon } from '../ui/icons'
import { iosPushHint, snoozeIosPushHint, type IosPushHint } from './iosPushHint'
import { enablePush } from './push'

/** iPhone、iPad 上顶部的一行提示：加到主屏幕，或者打开通知。点 × 七天内不再提示 */
export function IosPushBanner() {
  const { t } = useTranslation()
  const [mode, setMode] = useState<IosPushHint | null>(() => iosPushHint())
  const [guide, setGuide] = useState(false)
  const [busy, setBusy] = useState(false)
  if (!mode) return null

  const close = () => {
    snoozeIosPushHint()
    setMode(null)
  }
  const enable = async () => {
    setBusy(true)
    try {
      const state = await enablePush()
      setMode(state === 'denied' ? 'denied' : null)
    } catch {
      setMode(null)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <div className="update-banner ios-push-banner" role="status">
        {mode === 'install' ? <ShareIcon aria-hidden="true" /> : <BellIcon aria-hidden="true" />}
        <span>{t(`notifications.iosBanner.${mode}`)}</span>
        {mode === 'install' && (
          <Button size="small" onClick={() => setGuide(true)}>
            {t('notifications.iosBanner.how')}
          </Button>
        )}
        {mode === 'enable' && (
          <Button size="small" busy={busy} onClick={() => void enable()}>
            {t('notifications.iosBanner.enableNow')}
          </Button>
        )}
        <button type="button" className="icon-button icon-button-small" aria-label={t('notifications.iosBanner.later')} onClick={close}>
          <CloseIcon />
        </button>
      </div>
      <Dialog open={guide} title={t('notifications.iosBanner.guideTitle')} onClose={() => setGuide(false)}>
        <p className="field-hint">{t('notifications.iosBanner.guideLead')}</p>
        <ol className="ios-push-steps">
          <li>
            <span>{t('notifications.iosBanner.step1')}</span>
            <ShareIcon aria-hidden="true" />
          </li>
          <li>{t('notifications.iosBanner.step2')}</li>
          <li>{t('notifications.iosBanner.step3')}</li>
        </ol>
      </Dialog>
    </>
  )
}
