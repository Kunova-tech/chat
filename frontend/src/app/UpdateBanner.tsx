import { useTranslation } from 'react-i18next'
import { useAppUpdate } from '../lib/appUpdate'
import { Button } from '../ui/Button'

/** 手机外框用的（电脑上是头像旁边的 UpdateCard）：新版本已经准备好、页面还没刷新时，在顶部提示一行；点「刷新」马上换，不点的话切走窗口后会自己换 */
export function UpdateBanner() {
  const { t } = useTranslation()
  const ready = useAppUpdate((s) => s.ready)
  if (!ready) return null
  return (
    <div className="update-banner" role="status">
      <span>{t('app.updateReady')}</span>
      <Button size="small" onClick={() => window.location.reload()}>
        {t('app.updateNow')}
      </Button>
    </div>
  )
}
