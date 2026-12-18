import { useQueryClient } from '@tanstack/react-query'
import { useMemo, useState, type DragEvent, type MouseEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router'
import { useMe } from '../../api/account'
import {
  driveContentUrl,
  driveKey,
  driveZipUrl,
  useChannelLibrary,
  useDriveActions,
  useDriveExtras,
  useDriveFolder,
  useDriveTrash,
  useDriveUsage,
  useSharedWithMe,
  type DriveFolder,
  type DriveItem,
  type DriveRole,
} from '../../api/drive'
import { formatSize } from '../../api/files'
import { useNow } from '../../calendar/useNow'
import { ConvoMenu, type ConvoMenuItem } from '../../chat/ConvoMenu'
import { MOBILE, useMediaQuery } from '../../chat/useMediaQuery'
import { Button } from '../../ui/Button'
import { ErrorNotice } from '../../ui/ErrorNotice'
import { ArrowUpRightIcon, BellIcon, CheckIcon, ChevronRightIcon, CloseIcon, CommentIcon, DownloadIcon, FolderIcon, HashIcon, HistoryIcon, LockIcon, MinusIcon, MoreIcon, SendIcon, ShareIcon, StarIcon, TrashIcon, UndoIcon, UploadIcon, UsersIcon, ZipIcon } from '../../ui/icons'
import { Sheet } from '../../ui/Sheet'
import { fileTime } from '../fileKind'
import { DriveArt } from '../parts'
import { ConfirmDialog, MoveDialog, NameDialog, SendToChatDialog, ShareDialog } from './DriveDialogs'
import { DrivePreview } from './DrivePreview'
import { permissions, useItemActions, usePreviewer, type Pending } from './itemActions'
import { shareSummary } from './shareText'
import { SameNameDialog } from './SameNameDialog'
import { enqueueUploads, fromDrop } from './uploads'
import { ListEmpty } from '../../ui/ListEmpty'

function ItemBadge({ item }: { item: DriveItem }) {
  if (item.folder) {
    return (
      <span className="file-badge file-badge-folder" aria-hidden="true">
        <FolderIcon />
      </span>
    )
  }
  return <DriveArt item={item} />
}

/** 打开的弹窗 */
function PendingDialogs({ pending, setPending, parentId, channelId }: {
  pending: Pending
  setPending: (p: Pending) => void
  parentId: string | null
  channelId?: string | null
}) {
  const { t } = useTranslation()
  const actions = useDriveActions()
  const close = () => setPending(null)
  if (!pending) return null
  switch (pending.kind) {
    case 'newFolder':
      return (
        <NameDialog
          title={t('drive.newFolder')}
          submitLabel={t('drive.create')}
          onSubmit={(name) => actions.createFolder.mutateAsync({ parentId, channelId, name })}
          onClose={close}
        />
      )
    case 'rename':
      return (
        <NameDialog
          title={t('drive.renameTitle')}
          initial={pending.item.name}
          submitLabel={t('drive.save')}
          onSubmit={(name) => actions.rename.mutateAsync({ id: pending.item.id, name })}
          onClose={close}
        />
      )
    case 'move':
      return <MoveDialog items={pending.items} onClose={close} />
    case 'share':
      return <ShareDialog item={pending.item} onClose={close} onSendToChat={() => setPending({ kind: 'send', items: [pending.item] })} />
    case 'send':
      return <SendToChatDialog items={pending.items} onClose={close} />
    case 'delete': {
      const one = pending.items.length === 1 ? pending.items[0] : null
      const shared = pending.items.some((i) => i.shares.length > 0)
      return (
        <ConfirmDialog
          title={one ? t('drive.deleteTitle', { name: one.name }) : t('drive.deleteMany', { count: pending.items.length })}
          text={t(shared ? 'drive.deleteSharedText' : pending.items.some((i) => i.channelId) ? 'drive.deleteChannelText' : 'drive.deleteText')}
          confirmLabel={t('drive.delete')}
          onConfirm={async () => {
            for (const i of pending.items) await actions.remove.mutateAsync(i.id)
          }}
          onClose={close}
        />
      )
    }
  }
}

/** 点名字：文件夹进去，能预览的打开看，别的下载 */
function ItemLink({ item, className, children, label, folderHref, onFolder, onPreview }: {
  item: DriveItem
  className: string
  children: ReactNode
  label: string
  folderHref: (id: string) => string
  onFolder?: (id: string) => void
  onPreview?: (item: DriveItem) => void
}) {
  if (item.folder) {
    return onFolder ? (
      <button type="button" className={className} aria-label={label} onClick={() => onFolder(item.id)}>
        {children}
      </button>
    ) : (
      <Link to={folderHref(item.id)} className={className} aria-label={label}>
        {children}
      </Link>
    )
  }
  if (item.preview && onPreview) {
    return (
      <button type="button" className={className} aria-label={label} onClick={() => onPreview(item)}>
        {children}
      </button>
    )
  }
  return (
    <a href={driveContentUrl(item.id, true)} download={item.name} className={className} aria-label={label}>
      {children}
    </a>
  )
}

/** 频道里的「文件更新提醒」：有人传了新文件、新版本时在频道里说一声。团队负责人能开关，别人只看得到 */
function NoticesSwitch({ channelId, on, canChange }: { channelId: string; on: boolean; canChange: boolean }) {
  const { t } = useTranslation()
  const { notices } = useDriveExtras()
  return (
    <label className="drive-notices" title={t(canChange ? 'drive.notices.hint' : 'drive.notices.ownersOnly')}>
      <BellIcon />
      <span>{t('drive.notices.label')}</span>
      <input
        type="checkbox"
        role="switch"
        className="switch"
        checked={on}
        disabled={!canChange || notices.isPending}
        onChange={(e) => notices.mutate({ channelId, on: e.target.checked })}
      />
    </label>
  )
}

/** 名字后面的小标：收藏了、第几版、有几条没解决的评论（ADR-0029） */
export function ItemTags({ item }: { item: DriveItem }) {
  const { t } = useTranslation()
  return (
    <>
      {item.starred && <StarIcon className="drive-star" role="img" aria-hidden={false} aria-label={t('drive.starred')} />}
      {!item.folder && (item.version ?? 1) > 1 && (
        <span className="drive-tag" title={t('drive.versions.title')}>
          <HistoryIcon />
          {t('drive.versions.number', { n: item.version })}
        </span>
      )}
      {!item.folder && (item.comments ?? 0) > 0 && (
        <span className="drive-tag" aria-label={t('drive.comments.button', { count: item.comments })}>
          <CommentIcon />
          {item.comments}
        </span>
      )}
    </>
  )
}

function ItemName({ item, meta }: { item: DriveItem; meta: ReactNode }) {
  return (
    <span className="files-name">
      <ItemBadge item={item} />
      <span className="files-name-text">
        <span className="files-name-line">
          <span className="name-clip" title={item.name}>
            {item.name}
          </span>
          <ItemTags item={item} />
        </span>
        {meta && <span className="files-meta">{meta}</span>}
      </span>
    </span>
  )
}

function Check({ checked, label, onChange }: { checked: boolean | 'mixed'; label: string; onChange: () => void }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      className={`drive-check${checked ? ' is-on' : ''}`}
      onClick={(e) => {
        e.stopPropagation()
        onChange()
      }}
    >
      {checked === 'mixed' ? <MinusIcon /> : checked ? <CheckIcon /> : null}
    </button>
  )
}

/** 拖动网盘里的项（不是从电脑拖进来的文件）时带的数据类型 */
const DRAG_TYPE = 'application/x-chat-drive-items'

/** 在路由里打开的文件夹：我的最上层、某个文件夹（个人的、分享给我的、频道库里的） */
export function DriveFolderView({ folderId }: { folderId: string | null }) {
  return <DriveBrowser folderId={folderId} />
}

/** 频道文件库的最上层（/files/channel/:channelId） */
export function ChannelLibraryView({ channelId }: { channelId: string }) {
  return <DriveBrowser folderId={null} channelId={channelId} />
}

/**
 * 一个文件夹（或我的、频道库的最上层）的内容：电脑上一张表，左边能勾选，勾了顶上换成批量操作；
 * 鼠标移上去换成操作；能把文件拖到文件夹上移进去；手机上一行一项，⋯ 打开底部菜单。
 * embedded：放在频道的「文件」分页里，点文件夹不换地址，只换这里显示的文件夹
 */
export function DriveBrowser({ folderId, channelId = null, embedded = false }: {
  folderId: string | null
  channelId?: string | null
  embedded?: boolean
}) {
  const { t, i18n } = useTranslation()
  const narrow = useMediaQuery(MOBILE)
  const navigate = useNavigate()
  const client = useQueryClient()
  const meId = useMe().data?.id
  // 放在频道分页里时，打开的文件夹记在这里（不进地址）
  const [inner, setInner] = useState<string | null>(null)
  const openId = embedded ? inner : folderId
  const personal = useDriveFolder(openId, !!openId || !channelId)
  const library = useChannelLibrary(!openId ? channelId : null)
  const folder = !openId && channelId ? library : personal
  const actions = useDriveActions()
  const [pending, setPending] = useState<Pending>(null)
  const [menu, setMenu] = useState<{ item: DriveItem; x: number; y: number } | null>(null)
  const [dragging, setDragging] = useState(false)
  const [dropOn, setDropOn] = useState<string | null>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const data = folder.data
  const role: DriveRole = data?.role ?? 'viewer'
  const owner = role === 'owner'
  const writable = role !== 'viewer'
  const channel = data?.channel ?? null
  const space = channel?.id ?? channelId
  const items = useMemo(() => data?.items ?? [], [data])
  const previewable = useMemo(() => items.filter((i) => !i.folder && i.preview), [items])
  const previewer = usePreviewer(previewable, items)
  const openPreview = previewer.open
  const actionsFor = useItemActions(role, meId, setPending, openPreview)
  // 这个文件夹（或上面的）分享过：里面没单独分享的东西也跟着分享了，不能写「只有你」
  const inherited = !!data && (data.shares.length > 0 || data.sharedAbove)
  const shareText = (item: DriveItem) => (item.shares.length === 0 && inherited ? t('drive.inherited') : shareSummary(item.shares, t))
  const uploader = (item: DriveItem) => (item.createdBy && data?.people?.[item.createdBy]) || t('chat.formerMember')
  const folderHref = (id: string) => `/files/drive/${id}`
  const onFolder = embedded ? (id: string | null) => { setInner(id); setSelected(new Set()) } : undefined
  const refresh = () => void client.invalidateQueries({ queryKey: driveKey })

  if (folder.isError) {
    return (
      <section className="files-browser">
        <div className="files-status">
          <ErrorNotice error={folder.error} />
          {!embedded && (
            <Button variant="quiet" onClick={() => navigate('/files/drive')}>
              {t('drive.backToMine')}
            </Button>
          )}
        </div>
      </section>
    )
  }

  const folders = items.filter((i) => i.folder).length
  const counts = t('drive.counts', { folders, files: items.length - folders })
  // 手机上资料页里的频道文件：上面的切换已经写着「频道文件」，长长的权限说明不放（只留几个文件夹、几个文件）
  const lead = channel
    ? embedded && narrow
      ? null
      : t('drive.channelLead')
    : data?.id && !owner
      ? t(`drive.sharedLead.${role}`)
      : data?.shares.length
        ? t('drive.folderShared', { who: shareSummary(data.shares, t) })
        : null
  const itemMeta = (item: DriveItem) => (item.folder ? t('drive.itemCount', { count: item.childCount }) : formatSize(item.size, i18n.language))
  const openMenu = (item: DriveItem, e: MouseEvent<HTMLButtonElement>) => {
    const box = e.currentTarget.getBoundingClientRect()
    setMenu({ item, x: box.right, y: box.bottom + 4 })
  }

  // ---- 多选 ----
  const picked = items.filter((i) => selected.has(i.id))
  const toggle = (id: string) =>
    setSelected((s) => {
      const next = new Set(s)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  const allState: boolean | 'mixed' = picked.length === 0 ? false : picked.length === items.length ? true : 'mixed'
  const can = (key: 'move' | 'remove') => picked.length > 0 && picked.every((i) => permissions(i, role, meId)[key])
  const pickedBytes = picked.reduce((n, i) => n + i.size, 0)

  // ---- 拖动：从电脑拖进来是上传；拖网盘里的项到文件夹上是移进去 ----
  const movable = (item: DriveItem) => permissions(item, role, meId).move
  const onDragStart = (item: DriveItem, e: DragEvent) => {
    const ids = selected.has(item.id) ? picked.filter(movable).map((i) => i.id) : [item.id]
    e.dataTransfer.setData(DRAG_TYPE, JSON.stringify(ids))
    e.dataTransfer.effectAllowed = 'move'
  }
  const dropInto = async (target: DriveItem, e: DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setDropOn(null)
    setDragging(false)
    const raw = e.dataTransfer.getData(DRAG_TYPE)
    if (!raw) return
    const ids = (JSON.parse(raw) as string[]).filter((id) => id !== target.id)
    for (const id of ids) await actions.move.mutateAsync({ id, parentId: target.id }).catch(() => undefined)
    setSelected(new Set())
  }
  const onDrop = async (e: DragEvent) => {
    e.preventDefault()
    setDragging(false)
    if (!writable || !e.dataTransfer.types.includes('Files')) return
    const files = await fromDrop(e.dataTransfer)
    if (files.length) enqueueUploads(files, openId, refresh, openId ? null : space, items)
  }

  // 「我的文件」最上一层：手机上分区标签已经写着「我的文件」，标题只留给读屏（is-section）；进了子文件夹照常显示路径
  const crumbs = (
    <h1 id="drive-title" className={`files-heading drive-crumbs${(!channel || (embedded && narrow)) && !data?.id ? ' is-section' : ''}`}>
      {channel ? (
        <>
          {!embedded && channel.teamId ? (
            <Link to={`/files/team/${channel.teamId}`} className="drive-crumb">
              {channel.teamName}
            </Link>
          ) : null}
          <span className="drive-crumb-step">
            {!embedded && <ChevronRightIcon />}
            {data?.id || !embedded ? (
              embedded ? (
                <button type="button" className="drive-crumb" onClick={() => onFolder?.(null)}>
                  <HashIcon />
                  {channel.name}
                </button>
              ) : (
                <Link to={`/files/channel/${channel.id}`} className="drive-crumb">
                  <HashIcon />
                  {channel.name}
                </Link>
              )
            ) : (
              <span className="drive-crumb">{t('drive.channelFiles')}</span>
            )}
          </span>
        </>
      ) : data?.id && owner ? (
        <Link to="/files/drive" className="drive-crumb">
          {t('drive.mine')}
        </Link>
      ) : !data?.id ? (
        t('drive.mine')
      ) : (
        <Link to="/files/shared" className="drive-crumb">
          {t('drive.sharedWithMe')}
        </Link>
      )}
      {data?.path.map((c, i) => (
        <span key={c.id} className="drive-crumb-step">
          <ChevronRightIcon />
          {i === data.path.length - 1 ? (
            <span className="name-clip">{c.name}</span>
          ) : onFolder ? (
            <button type="button" className="drive-crumb name-clip" onClick={() => onFolder(c.id)}>
              {c.name}
            </button>
          ) : (
            <Link to={folderHref(c.id)} className="drive-crumb name-clip">
              {c.name}
            </Link>
          )}
        </span>
      ))}
    </h1>
  )

  const uploadButton = (
    <label className="btn btn-primary btn-small drive-upload-btn">
      <UploadIcon />
      {t('drive.upload')}
      <input
        type="file"
        multiple
        hidden
        onChange={(e) => {
          const list = Array.from(e.target.files ?? []).map((file) => ({ file, path: null }))
          if (list.length) enqueueUploads(list, openId, refresh, openId ? null : space, items)
          e.target.value = ''
        }}
      />
    </label>
  )

  const selectionBar = (
    <div className="drive-selection" role="toolbar" aria-label={t('drive.selection', { count: picked.length })}>
      <button type="button" className="files-act" aria-label={t('drive.clearSelection')} onClick={() => setSelected(new Set())}>
        <CloseIcon />
      </button>
      <p className="drive-selection-count">{t('drive.selectedCount', { count: picked.length, size: formatSize(pickedBytes, i18n.language) })}</p>
      {can('move') && (
        <Button variant="quiet" size="small" onClick={() => setPending({ kind: 'move', items: picked })}>
          <ArrowUpRightIcon />
          {t('drive.moveTo')}
        </Button>
      )}
      <a className="btn btn-quiet btn-small" href={driveZipUrl(picked.map((i) => i.id))} download>
        <ZipIcon />
        {t('drive.zip')}
      </a>
      {picked.some((i) => !i.folder) && (
        <Button variant="quiet" size="small" onClick={() => setPending({ kind: 'send', items: picked })}>
          <SendIcon />
          {t('drive.sendToChat')}
        </Button>
      )}
      {can('remove') && (
        <Button variant="quiet" size="small" className="drive-danger-text" onClick={() => setPending({ kind: 'delete', items: picked })}>
          <TrashIcon />
          {t('drive.delete')}
        </Button>
      )}
    </div>
  )

  return (
    <section
      className={`files-browser drive-view${dragging ? ' is-dragging' : ''}${embedded ? ' is-embedded' : ''}`}
      aria-labelledby="drive-title"
      onDragOver={(e) => {
        if (!writable || !e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        setDragging(true)
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false)
      }}
      onDrop={(e) => void onDrop(e)}
    >
      <div className="files-toolbar drive-toolbar">
        {crumbs}
        {writable && !narrow && (
          <Button variant="quiet" size="small" onClick={() => setPending({ kind: 'newFolder' })}>
            <FolderIcon />
            {t('drive.newFolder')}
          </Button>
        )}
        {embedded && writable && !narrow && uploadButton}
        {owner && !channel && data?.id && !narrow && (
          <Button variant="quiet" size="small" onClick={() => setPending({ kind: 'share', item: { ...asItem(data) } })}>
            <UsersIcon />
            {t('drive.share')}
          </Button>
        )}
      </div>
      {data && (
        <div className="drive-lead-row">
          <p className="files-meta drive-lead">
            {counts}
            {lead && ` · ${lead}`}
            {data.sharedAbove && ` · ${t('drive.sharedAbove')}`}
          </p>
          {channel && data.notices != null && !data.id && !narrow && <NoticesSwitch channelId={channel.id} on={data.notices} canChange={owner} />}
          {/* 手机上没有拖放，上传按钮放在这一行右边 */}
          {embedded && writable && narrow && uploadButton}
        </div>
      )}
      {/* 手机上「文件更新提醒」单独一行，像设置里的开关行 */}
      {data && channel && data.notices != null && !data.id && narrow && (
        <NoticesSwitch channelId={channel.id} on={data.notices} canChange={owner} />
      )}
      {picked.length > 0 && !narrow
        ? selectionBar
        : writable && !narrow && (
            <p className="drive-drop-hint">
              <UploadIcon />
              {t('drive.dropHint')}
            </p>
          )}

      {folder.isPending ? (
        <p className="files-status">{t('common.loading')}</p>
      ) : items.length === 0 ? (
        <ListEmpty icon={<FolderIcon />}>{t(channel ? (narrow ? 'drive.emptyChannelPhone' : 'drive.emptyChannel') : writable ? 'drive.emptyFolder' : 'drive.emptyShared')}</ListEmpty>
      ) : narrow ? (
        <ul className="files-rows">
          {items.map((item) => (
            <li key={item.id} className="files-row">
              <ItemLink item={item} className="files-row-open" label={t('files.open', { name: item.name })} folderHref={folderHref} onFolder={onFolder} onPreview={openPreview}>
                <ItemName
                  item={item}
                  meta={[
                    channel ? uploader(item) : owner ? shareText(item) : null,
                    item.folder ? itemMeta(item) : fileTime(item.updatedAt, i18n.language, t),
                  ].filter(Boolean).join(' · ')}
                />
              </ItemLink>
              <button type="button" className="files-act" aria-label={t('drive.moreFor', { name: item.name })} onClick={(e) => openMenu(item, e)}>
                <MoreIcon />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <table className="files-table drive-table">
          <thead>
            <tr>
              <th scope="col" className="drive-col-check">
                <Check
                  checked={allState}
                  label={t('drive.selectAll')}
                  onChange={() => setSelected(allState === true ? new Set() : new Set(items.map((i) => i.id)))}
                />
              </th>
              <th scope="col" className="files-col-name">{t('files.columns.name')}</th>
              {channel ? (
                <th scope="col" className="drive-col-share">{t('drive.columns.addedBy')}</th>
              ) : (
                owner && <th scope="col" className="drive-col-share">{t('drive.columns.shared')}</th>
              )}
              <th scope="col" className="drive-col-time">{t('drive.columns.modified')}</th>
              <th scope="col" className="drive-col-size">{t('drive.columns.size')}</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => {
              const isPicked = selected.has(item.id)
              return (
                <tr
                  key={item.id}
                  className={`files-tr${isPicked ? ' is-picked' : ''}${dropOn === item.id ? ' is-drop' : ''}`}
                  draggable={movable(item)}
                  onDragStart={(e) => onDragStart(item, e)}
                  onDragOver={(e) => {
                    if (!item.folder || !e.dataTransfer.types.includes(DRAG_TYPE)) return
                    e.preventDefault()
                    e.stopPropagation()
                    setDropOn(item.id)
                  }}
                  onDragLeave={() => setDropOn((d) => (d === item.id ? null : d))}
                  onDrop={(e) => void dropInto(item, e)}
                >
                  <td className="drive-col-check">
                    <Check checked={isPicked} label={t('drive.select', { name: item.name })} onChange={() => toggle(item.id)} />
                  </td>
                  <td>
                    <ItemLink item={item} className="files-open" label={t('files.open', { name: item.name })} folderHref={folderHref} onFolder={onFolder} onPreview={openPreview}>
                      <ItemName item={item} meta={dropOn === item.id ? <span className="drive-drop-label">{t('drive.dropInto', { name: item.name })}</span> : item.folder ? itemMeta(item) : null} />
                    </ItemLink>
                  </td>
                  {channel ? (
                    <td>
                      <span className="files-meta name-clip">{uploader(item)}</span>
                    </td>
                  ) : (
                    owner && (
                      <td>
                        <span className="files-meta drive-share-cell">
                          {item.shares.length === 0 && !inherited ? <LockIcon /> : <UsersIcon />}
                          <span className="name-clip">{shareText(item)}</span>
                        </span>
                      </td>
                    )
                  )}
                  <td>
                    <span className="files-meta drive-time">{fileTime(item.updatedAt, i18n.language, t)}</span>
                  </td>
                  <td className="files-time-cell">
                    <span className="files-time">{item.folder ? '—' : formatSize(item.size, i18n.language)}</span>
                    <span className="files-actions">
                      {permissions(item, role, meId).share && (
                        <button type="button" className="files-act" aria-label={t('drive.shareItem', { name: item.name })} title={t('drive.share')} onClick={() => setPending({ kind: 'share', item })}>
                          <UsersIcon />
                        </button>
                      )}
                      {!item.folder && (
                        <>
                          <button type="button" className="files-act" aria-label={t('drive.sendItem', { name: item.name })} title={t('drive.sendToChat')} onClick={() => setPending({ kind: 'send', items: [item] })}>
                            <SendIcon />
                          </button>
                          <a className="files-act" href={driveContentUrl(item.id, true)} download={item.name} aria-label={t('files.download')} title={t('files.download')}>
                            <DownloadIcon />
                          </a>
                        </>
                      )}
                      <button type="button" className="files-act" aria-label={t('drive.moreFor', { name: item.name })} title={t('drive.more')} onClick={(e) => openMenu(item, e)}>
                        <MoreIcon />
                      </button>
                    </span>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}

      {menu && !narrow && (
        <ConvoMenu x={menu.x} y={menu.y} alignRight label={t('drive.moreFor', { name: menu.item.name })} items={actionsFor(menu.item)} onClose={() => setMenu(null)} />
      )}
      {narrow && <ActionSheet item={menu?.item ?? null} items={menu ? actionsFor(menu.item) : []} onClose={() => setMenu(null)} />}
      {previewer.view && (
        <DrivePreview
          {...previewer.view}
          where={channel ? [channel.teamName, channel.name, ...(data?.path ?? []).map((c) => c.name)].filter(Boolean).join(' › ') : (data?.path ?? []).map((c) => c.name).join(' › ') || t('drive.mine')}
          onClose={previewer.close}
          onSend={(item) => setPending({ kind: 'send', items: [item] })}
          onShare={owner && !channel ? (item) => setPending({ kind: 'share', item }) : undefined}
        />
      )}
      <PendingDialogs
        pending={pending}
        setPending={(p) => {
          setPending(p)
          if (p === null) setSelected(new Set())
        }}
        parentId={openId}
        channelId={space}
      />
      {embedded && <SameNameDialog />}
    </section>
  )
}

/** 打开的文件夹本身当成一项（分享这个文件夹用） */
const asItem = (f: DriveFolder): DriveItem => ({
  id: f.id!,
  name: f.name ?? '',
  folder: true,
  size: 0,
  image: false,
  thumbnail: false,
  childCount: f.items.length,
  ownerId: f.ownerId,
  createdAt: '',
  updatedAt: '',
  shares: f.shares,
})

/** 手机上 ⋯ 打开的底部菜单 */
function ActionSheet({ item, items, onClose }: { item: DriveItem | null; items: ConvoMenuItem[]; onClose: () => void }) {
  const { t } = useTranslation()
  return (
    <Sheet open={item !== null} onClose={onClose} side="bottom" label={item ? t('drive.moreFor', { name: item.name }) : ''}>
      {item && (
        <>
          <div className="drive-sheet-head">
            <ItemBadge item={item} />
            <span className="sheet-title name-clip">{item.name}</span>
          </div>
          <div className="me-list">
            {items.map((a) => (
              <button
                key={a.key}
                type="button"
                className={`me-row${a.danger ? ' is-danger' : ''}`}
                onClick={() => {
                  onClose()
                  a.onSelect()
                }}
              >
                {a.icon}
                {a.label}
              </button>
            ))}
          </div>
        </>
      )}
    </Sheet>
  )
}

/** 「共享给我」：别人分享给我的文件和文件夹 */
export function SharedWithMeView() {
  const { t, i18n } = useTranslation()
  const narrow = useMediaQuery(MOBILE)
  const shared = useSharedWithMe()
  const [pending, setPending] = useState<Pending>(null)
  const list = useMemo(() => shared.data ?? [], [shared.data])
  const all = useMemo(() => list.map((s) => s.item), [list])
  const previewable = useMemo(() => all.filter((i) => !i.folder && i.preview), [all])
  const previewer = usePreviewer(previewable, all)
  const openPreview = previewer.open
  const folderHref = (id: string) => `/files/drive/${id}`
  const by = (name?: string | null) => name ?? t('chat.formerMember')
  return (
    <section className="files-browser" aria-labelledby="drive-shared-title">
      <div className="files-toolbar">
        <h1 id="drive-shared-title" className="files-heading is-section">{t('drive.sharedWithMe')}</h1>
      </div>
      <p className="files-meta drive-lead">{t('drive.sharedWithMeLead')}</p>
      {shared.isError ? (
        <ErrorNotice error={shared.error} />
      ) : shared.isPending ? (
        <p className="files-status">{t('common.loading')}</p>
      ) : list.length === 0 ? (
        <ListEmpty icon={<ShareIcon />}>{t('drive.emptySharedWithMe')}</ListEmpty>
      ) : narrow ? (
        <ul className="files-rows">
          {list.map((s) => (
            <li key={s.item.id} className="files-row">
              <ItemLink item={s.item} className="files-row-open" label={t('files.open', { name: s.item.name })} folderHref={folderHref} onPreview={openPreview}>
                <ItemName item={s.item} meta={`${by(s.sharedByName)} · ${t(`drive.roles.${s.role}`)} · ${fileTime(s.sharedAt, i18n.language, t)}`} />
              </ItemLink>
              {!s.item.folder && (
                <button type="button" className="files-act" aria-label={t('drive.sendItem', { name: s.item.name })} onClick={() => setPending({ kind: 'send', items: [s.item] })}>
                  <SendIcon />
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <table className="files-table drive-table">
          <thead>
            <tr>
              <th scope="col" className="files-col-name">{t('files.columns.name')}</th>
              <th scope="col" className="drive-col-share">{t('drive.columns.sharedBy')}</th>
              <th scope="col" className="drive-col-time">{t('drive.columns.role')}</th>
              <th scope="col" className="drive-col-size">{t('drive.columns.sharedAt')}</th>
            </tr>
          </thead>
          <tbody>
            {list.map((s) => (
              <tr key={s.item.id} className="files-tr">
                <td>
                  <ItemLink item={s.item} className="files-open" label={t('files.open', { name: s.item.name })} folderHref={folderHref} onPreview={openPreview}>
                    <ItemName item={s.item} meta={s.item.folder ? t('drive.itemCount', { count: s.item.childCount }) : formatSize(s.item.size, i18n.language)} />
                  </ItemLink>
                </td>
                <td>
                  <span className="name-clip">{by(s.sharedByName)}</span>
                </td>
                <td>
                  <span className="files-meta drive-time">{t(`drive.roles.${s.role}`)}</span>
                </td>
                <td className="files-time-cell">
                  <span className="files-time">{fileTime(s.sharedAt, i18n.language, t)}</span>
                  {!s.item.folder && (
                    <span className="files-actions">
                      <button type="button" className="files-act" aria-label={t('drive.sendItem', { name: s.item.name })} title={t('drive.sendToChat')} onClick={() => setPending({ kind: 'send', items: [s.item] })}>
                        <SendIcon />
                      </button>
                      <a className="files-act" href={driveContentUrl(s.item.id, true)} download={s.item.name} aria-label={t('files.download')} title={t('files.download')}>
                        <DownloadIcon />
                      </a>
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {previewer.view && (
        <DrivePreview
          {...previewer.view}
          where={t('drive.sharedWithMe')}
          onClose={previewer.close}
          onSend={(item) => setPending({ kind: 'send', items: [item] })}
        />
      )}
      <PendingDialogs pending={pending} setPending={setPending} parentId={null} />
    </section>
  )
}

/** 空间条：我的文件一段、回收站一段 */
export function SpaceBar({ big = false }: { big?: boolean }) {
  const { t, i18n } = useTranslation()
  const usage = useDriveUsage().data
  if (!usage) return null
  const size = (n: number) => formatSize(n, i18n.language)
  const pct = (n: number) => `${Math.min(100, (n / Math.max(1, usage.quota)) * 100)}%`
  const files = usage.used - usage.trash
  return (
    <div className={`drive-space${big ? ' is-big' : ''}`}>
      <p className="drive-space-line">
        <span className="drive-space-title">{big ? t('drive.usedBig', { used: size(usage.used) }) : t('drive.space')}</span>
        <span className="files-meta">
          {big ? t('drive.leftOf', { quota: size(usage.quota), left: size(Math.max(0, usage.quota - usage.used)) }) : `${size(usage.used)} / ${size(usage.quota)}`}
        </span>
      </p>
      <div className="drive-bar" role="img" aria-label={t('drive.spaceLabel', { files: size(files), trash: size(usage.trash), quota: size(usage.quota) })}>
        <i style={{ width: pct(files) }} />
        <i className="is-trash" style={{ width: pct(usage.trash) }} />
      </div>
      {big ? (
        <p className="files-meta drive-space-legend">
          <span>
            <i className="drive-dot" />
            {t('drive.legendFiles', { size: size(files) })}
          </span>
          <span>
            <i className="drive-dot is-trash" />
            {t('drive.legendTrash', { size: size(usage.trash) })}
          </span>
          <span>{t('drive.chatFree')}</span>
        </p>
      ) : (
        usage.trash > 0 && <p className="files-meta drive-space-note">{t('drive.trashTakes', { size: size(usage.trash) })}</p>
      )}
    </div>
  )
}

/** 回收站：放 30 天，快到期的标出来；恢复、永久删除、清空 */
export function TrashView() {
  const { t, i18n } = useTranslation()
  const narrow = useMediaQuery(MOBILE)
  const trash = useDriveTrash()
  const actions = useDriveActions()
  const [confirm, setConfirm] = useState<{ id: string; name: string } | 'all' | null>(null)
  const list = trash.data ?? []
  const now = useNow(60_000)
  const daysLeft = (iso: string) => Math.max(1, Math.ceil((new Date(iso).getTime() - now) / 86_400_000))
  const where = (x: { location?: string | null; channel?: { name?: string | null; teamName?: string | null } | null }) => {
    const root = x.channel ? [x.channel.teamName, x.channel.name].filter(Boolean).join(' › ') : t('drive.mine')
    return x.location ? `${root} › ${x.location}` : root
  }
  const left = (iso: string) => {
    const days = daysLeft(iso)
    return <span className={days <= 3 ? 'drive-expiring' : 'files-time'}>{t(days <= 3 ? 'drive.expiresSoon' : 'drive.daysLeft', { count: days })}</span>
  }
  const rowActions = (id: string, name: string) => (
    <span className="files-actions drive-trash-actions">
      <Button variant="quiet" size="small" busy={actions.restore.isPending && actions.restore.variables === id} onClick={() => actions.restore.mutate(id)}>
        <UndoIcon />
        {t('drive.restore')}
      </Button>
      <Button variant="text" size="small" className="drive-danger-text" onClick={() => setConfirm({ id, name })}>
        {t('drive.purge')}
      </Button>
    </span>
  )
  return (
    <section className="files-browser" aria-labelledby="drive-trash-title">
      <div className="files-toolbar">
        <h1 id="drive-trash-title" className="files-heading is-section">{t('drive.trash')}</h1>
        {list.length > 0 && (
          <Button variant="danger" size="small" className="drive-empty-trash" onClick={() => setConfirm('all')}>
            <TrashIcon />
            {t('drive.emptyTrash')}
          </Button>
        )}
      </div>
      <p className="files-meta drive-lead">{t('drive.trashLead')}</p>
      <div className="drive-space-card">
        <SpaceBar big />
        <p className="files-meta drive-space-aside">{t('drive.fullNote')}</p>
      </div>
      <ErrorNotice error={actions.restore.error} />
      {trash.isError ? (
        <ErrorNotice error={trash.error} />
      ) : trash.isPending ? (
        <p className="files-status">{t('common.loading')}</p>
      ) : list.length === 0 ? (
        <ListEmpty icon={<TrashIcon />}>{t('drive.emptyTrashText')}</ListEmpty>
      ) : narrow ? (
        <ul className="files-rows">
          {list.map((x) => (
            <li key={x.item.id} className="files-row drive-trash-row">
              <ItemName item={x.item} meta={<>{where(x)} · {left(x.expiresAt)}</>} />
              {rowActions(x.item.id, x.item.name)}
            </li>
          ))}
        </ul>
      ) : (
        <table className="files-table drive-table">
          <thead>
            <tr>
              <th scope="col" className="files-col-name">{t('files.columns.name')}</th>
              <th scope="col" className="drive-col-share">{t('drive.columns.from')}</th>
              <th scope="col" className="drive-col-time">{t('drive.columns.deleted')}</th>
              <th scope="col" className="drive-col-left">{t('drive.columns.left')}</th>
            </tr>
          </thead>
          <tbody>
            {list.map((x) => (
              <tr key={x.item.id} className="files-tr">
                <td>
                  <ItemName
                    item={x.item}
                    meta={x.item.folder ? t('drive.trashFolderMeta', { count: x.descendants, size: formatSize(x.bytes, i18n.language) }) : formatSize(x.bytes, i18n.language)}
                  />
                </td>
                <td>
                  <span className="files-meta name-clip">{where(x)}</span>
                </td>
                <td>
                  <span className="files-meta drive-time">{fileTime(x.deletedAt, i18n.language, t)}</span>
                </td>
                <td className="files-time-cell">
                  <span className="files-time drive-left">{left(x.expiresAt)}</span>
                  {rowActions(x.item.id, x.item.name)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {confirm === 'all' && (
        <ConfirmDialog
          title={t('drive.emptyTrashTitle')}
          text={t('drive.emptyTrashConfirm', { count: list.length })}
          confirmLabel={t('drive.emptyTrash')}
          onConfirm={() => actions.emptyTrash.mutateAsync()}
          onClose={() => setConfirm(null)}
        />
      )}
      {confirm && confirm !== 'all' && (
        <ConfirmDialog
          title={t('drive.purgeTitle', { name: confirm.name })}
          text={t('drive.purgeText')}
          confirmLabel={t('drive.purge')}
          onConfirm={() => actions.purge.mutateAsync(confirm.id)}
          onClose={() => setConfirm(null)}
        />
      )}
    </section>
  )
}
