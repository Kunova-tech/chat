import { useTranslation } from 'react-i18next'
import { errorMessage } from '../lib/errors'

export function ErrorNotice({ error }: { error: unknown }) {
  const { t } = useTranslation()
  if (!error) return null
  return (
    <div className="notice notice-error" role="alert">
      {errorMessage(error, t)}
    </div>
  )
}
