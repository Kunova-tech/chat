// 只有开发版 App（app.chat.mobile.dev）有：模拟一个来电，看锁屏来电界面。正式的来电要等项目 3 的后端
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../ui/Button'
import { native } from './bridge'

const DELAY_SECONDS = 5

export function DebugCallButton() {
  const { t } = useTranslation()
  const [dev, setDev] = useState(false)
  const [scheduled, setScheduled] = useState(false)

  useEffect(() => {
    let live = true
    native
      ?.getInfo()
      .then((info) => live && setDev(info.dev))
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [])

  if (!dev || !native?.debugIncomingCall) return null
  const ring = native.debugIncomingCall

  const start = () => {
    setScheduled(true)
    void ring({ callerName: t('devTools.callerName'), delaySeconds: DELAY_SECONDS }).catch(() => setScheduled(false))
  }

  return (
    <section className="profile-section" aria-labelledby="dev-tools-title">
      <h2 className="profile-section-title" id="dev-tools-title">
        {t('devTools.title')}
      </h2>
      <div className="profile-actions">
        <Button variant="quiet" onClick={start}>
          {t('devTools.simulateCall')}
        </Button>
      </div>
      {scheduled && <p className="field-hint">{t('devTools.callScheduled', { seconds: DELAY_SECONDS })}</p>}
    </section>
  )
}
