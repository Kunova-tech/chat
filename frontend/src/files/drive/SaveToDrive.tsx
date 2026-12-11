import { useTranslation } from 'react-i18next'
import { useDriveActions } from '../../api/drive'
import { errorMessage } from '../../lib/errors'
import { CheckIcon, FolderIcon } from '../../ui/icons'

/**
 * 聊天里的文件「存到我的文件」：存一份到网盘最上层（占自己的空间），存好了换成勾。
 * 给了 channelId 是「存到频道文件」：存到那个频道文件库的最上层（占团队空间）
 */
export function SaveToDrive({ attachmentId, name, channelId }: { attachmentId: string; name: string; channelId?: string }) {
  const { t } = useTranslation()
  const { saveAttachment } = useDriveActions()
  const saved = saveAttachment.isSuccess
  const label = saved
    ? t('drive.savedToDrive')
    : saveAttachment.error
      ? errorMessage(saveAttachment.error, t)
      : `${t(channelId ? 'drive.saveToChannel' : 'drive.saveToDrive')}：${name}`
  return (
    <button
      type="button"
      className={`files-act${saved ? ' is-saved' : ''}`}
      aria-label={label}
      title={saved ? t('drive.savedToDrive') : saveAttachment.error ? label : t(channelId ? 'drive.saveToChannel' : 'drive.saveToDrive')}
      disabled={saveAttachment.isPending || saved}
      onClick={() => saveAttachment.mutate({ attachmentId, channelId })}
    >
      {saved ? <CheckIcon /> : <FolderIcon />}
    </button>
  )
}
