import { useTranslation } from 'react-i18next'
import { useLocation, useNavigate } from 'react-router'
import { ArrowLeftIcon } from './icons'

/**
 * 电脑上从头像菜单打开的页面（个人资料、设置）左上角的返回：回到刚才那一页；
 * 直接打开这个地址、没有上一页时回「聊天」。手机外框顶部栏自己有返回，不用这个
 */
export function PageBack() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { key } = useLocation()
  return (
    <button
      type="button"
      className="icon-button icon-button-small page-back"
      data-app-back
      aria-label={t('common.back')}
      title={t('common.back')}
      onClick={() => (key === 'default' ? navigate('/chat') : navigate(-1))}
    >
      <ArrowLeftIcon />
    </button>
  )
}
