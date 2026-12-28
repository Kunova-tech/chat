import { useTranslation } from 'react-i18next'
import { useDriveStarred } from '../api/drive'
import { useFileOverview } from '../api/fileCenter'
import { ErrorNotice } from '../ui/ErrorNotice'
import { StarIcon } from '../ui/icons'
import { ListEmpty } from '../ui/ListEmpty'
import { StarredDrive } from './drive/TeamFiles'
import { FileBrowser } from './FileBrowser'

/**
 * 「收藏」：我的文件、频道文件库里收藏的。以前「文件」页还列聊天附件的时候收藏过的，
 * 接着放在下面（不然就找不到了），全取消了这一段就没有了
 */
export function StarredView() {
  const { t } = useTranslation()
  const drive = useDriveStarred()
  const fromChats = useFileOverview().data?.starred ?? 0
  return (
    <>
      <h1 className="files-heading is-section">{t('files.starredTab')}</h1>
      {drive.isError ? (
        <ErrorNotice error={drive.error} />
      ) : drive.isPending ? (
        <p className="files-status">{t('common.loading')}</p>
      ) : drive.data.length === 0 && fromChats === 0 ? (
        <ListEmpty icon={<StarIcon />}>{t('files.emptyStarred')}</ListEmpty>
      ) : (
        <StarredDrive />
      )}
      {fromChats > 0 && <FileBrowser title={t('files.starredInChats')} filter={{ scope: 'starred' }} />}
    </>
  )
}
