import { useTranslation } from 'react-i18next'

export function FullPageLoading() {
  const { t } = useTranslation()
  return (
    <div className="full-loading" role="status">
      <span className="spinner" aria-hidden="true" />
      <span className="visually-hidden">{t('common.loading')}</span>
    </div>
  )
}
