import { useTranslation } from 'react-i18next'
import { useDriveItem } from '../../api/drive'
import { Dialog } from '../../ui/Dialog'
import { ErrorNotice } from '../../ui/ErrorNotice'
import { DrivePreview, type PreviewPanel } from './DrivePreview'
import { placeText } from './place'

/**
 * 只知道 id 时打开一个文件（聊天里的文件更新提醒、「动态」里的评论）：先查它在哪，再像列表里一样预览。
 * 已经删了、看不到了的说一声
 */
export function DriveItemPreview({ itemId, panel = null, onClose }: { itemId: string; panel?: PreviewPanel; onClose: () => void }) {
  const { t } = useTranslation()
  const found = useDriveItem(itemId)
  if (found.isError) {
    return (
      <Dialog open title={t('drive.gone')} onClose={onClose}>
        <ErrorNotice error={found.error} />
      </Dialog>
    )
  }
  if (!found.data) return null
  return (
    <DrivePreview
      items={[found.data.item]}
      index={0}
      where={placeText(found.data, t)}
      panel={panel}
      onIndex={() => undefined}
      onClose={onClose}
    />
  )
}
