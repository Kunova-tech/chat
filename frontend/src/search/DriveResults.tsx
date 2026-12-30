import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { useDriveSearch, type DriveItem } from '../api/drive'
import { FileBadgeIcon } from '../files/parts'
import { DrivePreview } from '../files/drive/DrivePreview'
import { OpenFile } from '../files/drive/OpenFile'
import { placeHref, placeText } from '../files/drive/place'
import { FolderIcon } from '../ui/icons'

/** 搜索页最多列几个文件 */
const LIMIT = 8

function Badge({ item }: { item: DriveItem }) {
  return item.folder ? (
    <span className="file-badge file-badge-folder" aria-hidden="true">
      <FolderIcon />
    </span>
  ) : (
    <FileBadgeIcon file={{ mimeType: item.mimeType ?? '', fileName: item.name }} />
  )
}

/**
 * 搜索页上「文件」那一组（ADR-0028）：网盘、共享给我、频道文件库里名字对得上的，只有我能打开的。
 * 只按名字找，不看文件里面的字。能预览的点了直接打开看，文件夹点了进去。没有对得上的就不显示
 */
export function DriveResults({ q }: { q: string }) {
  const { t } = useTranslation()
  const found = useDriveSearch(q, LIMIT)
  // 记的是哪个文件，不是第几个：列表重新拉过顺序会变（「最近打开」）
  const [openId, setOpenId] = useState<string | null>(null)
  const list = found.data && !found.isPlaceholderData ? found.data : []
  const previewable = list.filter((x) => !x.item.folder && x.item.preview)
  const at = previewable.findIndex((p) => p.item.id === openId)
  if (list.length === 0) return null
  return (
    <section className="search-people search-drive" aria-labelledby="search-drive-title">
      <h2 id="search-drive-title" className="search-group-title">
        {t('search.files')}
      </h2>
      <ul className="search-results">
        {list.map((x) => {
          const body = (
            <>
              <Badge item={x.item} />
              <span className="search-result-main">
                <span className="search-result-sender name-clip">{x.item.name}</span>
                <span className="search-result-meta name-clip">{placeText(x, t)}</span>
              </span>
            </>
          )
          return (
            <li key={x.item.id}>
              {!x.item.folder && x.item.preview ? (
                <OpenFile item={x.item} className="search-result search-person" onOpen={() => setOpenId(x.item.id)}>
                  {body}
                </OpenFile>
              ) : (
                <Link className="search-result search-person" to={x.item.folder ? `/files/drive/${x.item.id}` : placeHref(x)}>
                  {body}
                </Link>
              )}
            </li>
          )
        })}
      </ul>
      {at >= 0 && (
        <DrivePreview
          items={previewable.map((p) => p.item)}
          index={at}
          where={previewable[at] ? placeText(previewable[at], t) : null}
          onIndex={(i) => setOpenId(previewable[i].item.id)}
          onClose={() => setOpenId(null)}
        />
      )}
    </section>
  )
}
