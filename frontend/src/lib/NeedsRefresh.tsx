import { useTranslation } from 'react-i18next'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'

/** 用到时才下载的界面下载不到（多半是新版本上线了，见 lazyPanel.tsx）时显示：关掉就等于关掉了本来要打开的东西 */
export function NeedsRefresh({ onClose, retry }: { onClose: () => void; retry: () => void }) {
  const { t } = useTranslation()
  const close = () => {
    retry()
    onClose()
  }
  return (
    <Dialog
      open
      title={t('app.updateReady')}
      onClose={close}
      actions={
        <>
          <Button variant="quiet" onClick={close}>
            {t('common.close')}
          </Button>
          <Button onClick={() => window.location.reload()}>{t('app.updateNow')}</Button>
        </>
      }
    >
      <p className="dialog-text">{t('app.reloadToUse')}</p>
    </Dialog>
  )
}
