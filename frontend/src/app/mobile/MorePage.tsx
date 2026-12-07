import { useTranslation } from 'react-i18next'
import { Link, Navigate } from 'react-router'
import { useMe } from '../../api/account'
import { AppUpdateRow } from '../../native/AppUpdateRow'
import { DownloadAppLink } from '../../native/DownloadAppLink'
import { SearchIcon, ShieldIcon } from '../../ui/icons'
import { useMobileShell } from './useMobileShell'

/**
 * 手机「更多」标签（/more）：现在有搜索，管理员多一个管理后台，安卓手机浏览器里多一个「下载安卓 App」，安卓 App 里多一个「检查更新」。以后做了日历、通话，入口加在这里。
 * 还没做的功能不放占位。电脑上这个地址回「聊天」
 */
export function MorePage() {
  const { t } = useTranslation()
  const mobile = useMobileShell()
  const me = useMe().data
  if (!mobile) return <Navigate to="/chat" replace />
  return (
    <ul className="more-list" aria-label={t('mobile.tabs.more')}>
      <li>
        <Link to="/search" className="me-row">
          <SearchIcon />
          {t('search.title')}
        </Link>
      </li>
      {me?.role === 'superadmin' && (
        <li>
          <Link to="/admin" className="me-row">
            <ShieldIcon />
            {t('mobile.me.admin')}
          </Link>
        </li>
      )}
      <DownloadAppLink variant="row" />
      <AppUpdateRow />
    </ul>
  )
}
