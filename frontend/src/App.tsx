import { useTranslation } from 'react-i18next'
import { useServerHealth } from './api/health'
import './App.css'

export default function App() {
  const { t } = useTranslation()
  const health = useServerHealth()

  const status = health.isPending
    ? t('status.checking')
    : health.data?.status === 'UP'
      ? t('status.up')
      : t('status.down')

  return (
    <div className="shell">
      <aside className="sidebar">
        <h1 className="brand">{t('app.name')}</h1>
        <h2>{t('sidebar.teams')}</h2>
        <p className="muted">{t('sidebar.empty')}</p>
      </aside>
      <main className="main">
        <p className="muted">{t('main.placeholder')}</p>
      </main>
      <footer className="status" role="status">
        {status}
      </footer>
    </div>
  )
}
