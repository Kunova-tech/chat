import { useTranslation } from 'react-i18next'
import { useDriveActions } from '../../api/drive'
import { errorMessage } from '../../lib/errors'
import { CheckIcon, FolderIcon } from '../../ui/icons'

/**
 * 聊天里的文件「存到我的文件」：存一份到网盘最上层（占自己的空间），存好了换成勾
 */
export function SaveToDrive({ attachmentId, name }: { attachmentId: string; name: string }) {
  const { t } = useTranslation()
  const { saveAttachment } = useDriveActions()
  const saved = saveAttachment.isSuccess
  const label = saved
    ? t('drive.savedToDrive')
    : saveAttachment.error
      ? errorMessage(saveAttachment.error, t)
      : `${t('drive.saveToDrive')}：${name}`
  return (
    <button
      type="button"
      className={`files-act${saved ? ' is-saved' : ''}`}
      aria-label={label}
      title={saved ? t('drive.savedToDrive') : saveAttachment.error ? label : t('drive.saveToDrive')}
      disabled={saveAttachment.isPending || saved}
      onClick={() => saveAttachment.mutate({ attachmentId })}
    >
      {saved ? <CheckIcon /> : <FolderIcon />}
    </button>
  )
}
