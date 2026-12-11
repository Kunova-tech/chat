import { useQueryClient } from '@tanstack/react-query'
import { useState, type DragEvent, type MouseEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate, useParams } from 'react-router'
import {
  driveContentUrl,
  driveKey,
  useDriveActions,
  useDriveFolder,
  useDriveTrash,
  useDriveUsage,
  useSharedWithMe,
  type DriveFolder,
  type DriveItem,
} from '../../api/drive'
import { formatSize } from '../../api/files'
import { useNow } from '../../calendar/useNow'
import { ConvoMenu, type ConvoMenuItem } from '../../chat/ConvoMenu'
import { MOBILE, useMediaQuery } from '../../chat/useMediaQuery'
import { Button } from '../../ui/Button'
import { ErrorNotice } from '../../ui/ErrorNotice'
import {
  ArrowUpRightIcon,
  ChevronRightIcon,
  DownloadIcon,
  FolderIcon,
  LockIcon,
  MoreIcon,
  PencilIcon,
  SendIcon,
  TrashIcon,
  UndoIcon,
  UploadIcon,
  UsersIcon,
} from '../../ui/icons'
import { Sheet } from '../../ui/Sheet'
import { fileTime } from '../fileKind'
import { FileBadgeIcon } from '../parts'
import { ConfirmDialog, MoveDialog, NameDialog, SendToChatDialog, ShareDialog } from './DriveDialogs'
import { shareSummary } from './shareText'
import { enqueueUploads, fromDrop } from './uploads'

function ItemBadge({ item }: { item: DriveItem }) {
  if (item.folder) {
    return (
      <span className="file-badge file-badge-folder" aria-hidden="true">
        <FolderIcon />
      </span>
    )
  }
  return <FileBadgeIcon file={{ mimeType: item.mimeType ?? '', fileName: item.name }} />
}

type Pending =
  | { kind: 'share' | 'send' | 'rename' | 'move' | 'delete'; item: DriveItem }
  | { kind: 'newFolder' }
  | null

/** 一项能做的事：分享、发到聊天、下载、改名、移动、删除，按我对它的权限 */
function useItemActions(role: DriveFolder['role'] | 'viewer' | 'editor', setPending: (p: Pending) => void) {
  const { t } = useTranslation()
  return (item: DriveItem): ConvoMenuItem[] => {
    const owner = role === 'owner'
    const canEdit = owner || role === 'editor'
    const items: ConvoMenuItem[] = []
    if (owner) items.push({ key: 'share', label: t('drive.share'), icon: <UsersIcon />, onSelect: () => setPending({ kind: 'share', item }) })
    if (!item.folder) {
      items.push({ key: 'send', label: t('drive.sendToChat'), icon: <SendIcon />, onSelect: () => setPending({ kind: 'send', item }) })
      items.push({
        key: 'download',
        label: t('files.download'),
        icon: <DownloadIcon />,
        onSelect: () => {
          const a = document.createElement('a')
          a.href = driveContentUrl(item.id, true)
          a.download = item.name
          a.click()
        },
      })
    }
    if (canEdit) items.push({ key: 'rename', label: t('drive.rename'), icon: <PencilIcon />, separated: true, onSelect: () => setPending({ kind: 'rename', item }) })
    if (owner) items.push({ key: 'move', label: t('drive.move'), icon: <ArrowUpRightIcon />, onSelect: () => setPending({ kind: 'move', item }) })
    if (canEdit) items.push({ key: 'delete', label: t('drive.delete'), icon: <TrashIcon />, danger: true, onSelect: () => setPending({ kind: 'delete', item }) })
    return items
  }
}

/** 打开的弹窗 */
function PendingDialogs({ pending, setPending, parentId }: { pending: Pending; setPending: (p: Pending) => void; parentId: string | null }) {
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
          onSubmit={(name) => actions.createFolder.mutateAsync({ parentId, name })}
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
      return <MoveDialog item={pending.item} onClose={close} />
    case 'share':
      return <ShareDialog item={pending.item} onClose={close} onSendToChat={() => setPending({ kind: 'send', item: pending.item })} />
    case 'send':
      return <SendToChatDialog item={pending.item} onClose={close} />
    case 'delete':
      return (
        <ConfirmDialog
          title={t('drive.deleteTitle', { name: pending.item.name })}
          text={t(pending.item.shares.length > 0 ? 'drive.deleteSharedText' : 'drive.deleteText')}
          confirmLabel={t('drive.delete')}
          onConfirm={() => actions.remove.mutateAsync(pending.item.id)}
          onClose={close}
        />
      )
  }
}

/** 点名字：文件夹进去，图片视频在新标签页里看，别的下载 */
function ItemLink({ item, className, children, label }: { item: DriveItem; className: string; children: ReactNode; label: string }) {
  if (item.folder) {
    return (
      <Link to={`/files/drive/${item.id}`} className={className} aria-label={label}>
        {children}
      </Link>
    )
  }
  const media = item.image || item.mimeType?.startsWith('video/')
  return media ? (
    <a href={driveContentUrl(item.id)} target="_blank" rel="noreferrer" className={className} aria-label={label}>
      {children}
    </a>
  ) : (
    <a href={driveContentUrl(item.id, true)} download={item.name} className={className} aria-label={label}>
      {children}
    </a>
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
        </span>
        {meta && <span className="files-meta">{meta}</span>}
      </span>
    </span>
  )
}

/** 一个文件夹（或我的最上层）的内容：电脑上一张表，鼠标移上去换成操作；手机上一行一项，⋯ 打开底部菜单 */
export function DriveFolderView() {
  const { t, i18n } = useTranslation()
  const { folderId = null } = useParams()
  const narrow = useMediaQuery(MOBILE)
  const navigate = useNavigate()
  const client = useQueryClient()
  const folder = useDriveFolder(folderId)
  const [pending, setPending] = useState<Pending>(null)
  const [menu, setMenu] = useState<{ item: DriveItem; x: number; y: number } | null>(null)
  const [dragging, setDragging] = useState(false)
  const data = folder.data
  const role = data?.role ?? 'viewer'
  const owner = role === 'owner'
  const writable = role !== 'viewer'
  const actionsFor = useItemActions(role, setPending)
  // 这个文件夹（或上面的）分享过：里面没单独分享的东西也跟着分享了，不能写「只有你」
  const inherited = !!data && (data.shares.length > 0 || data.sharedAbove)
  const shareText = (item: DriveItem) => (item.shares.length === 0 && inherited ? t('drive.inherited') : shareSummary(item.shares, t))

  if (folder.isError) {
    return (
      <section className="files-browser">
        <div className="files-status">
          <ErrorNotice error={folder.error} />
          <Button variant="quiet" onClick={() => navigate('/files/drive')}>
            {t('drive.backToMine')}
          </Button>
        </div>
      </section>
    )
  }

  const items = data?.items ?? []
  const folders = items.filter((i) => i.folder).length
  const counts = t('drive.counts', { folders, files: items.length - folders })
  const lead = data?.id && !owner ? t(`drive.sharedLead.${role}`) : data?.shares.length ? t('drive.folderShared', { who: shareSummary(data.shares, t) }) : null

  const itemMeta = (item: DriveItem) => (item.folder ? t('drive.itemCount', { count: item.childCount }) : formatSize(item.size, i18n.language))
  const openMenu = (item: DriveItem, e: MouseEvent<HTMLButtonElement>) => {
    const box = e.currentTarget.getBoundingClientRect()
    setMenu({ item, x: box.right, y: box.bottom + 4 })
  }

  const onDrop = async (e: DragEvent) => {
    e.preventDefault()
    setDragging(false)
    if (!writable) return
    const files = await fromDrop(e.dataTransfer)
    if (files.length) enqueueUploads(files, folderId, () => void client.invalidateQueries({ queryKey: driveKey }))
  }

  return (
    <section
      className={`files-browser drive-view${dragging ? ' is-dragging' : ''}`}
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
        <h1 id="drive-title" className="files-heading drive-crumbs">
          {data?.id && owner ? (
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
              ) : (
                <Link to={`/files/drive/${c.id}`} className="drive-crumb name-clip">
                  {c.name}
                </Link>
              )}
            </span>
          ))}
        </h1>
        {writable && !narrow && (
          <Button variant="quiet" size="small" onClick={() => setPending({ kind: 'newFolder' })}>
            <FolderIcon />
            {t('drive.newFolder')}
          </Button>
        )}
        {owner && data?.id && !narrow && (
          <Button variant="quiet" size="small" onClick={() => setPending({ kind: 'share', item: { ...asItem(data) } })}>
            <UsersIcon />
            {t('drive.share')}
          </Button>
        )}
      </div>
      {data && (
        <p className="files-meta drive-lead">
          {counts}
          {lead && ` · ${lead}`}
          {data.sharedAbove && ` · ${t('drive.sharedAbove')}`}
        </p>
      )}
      {writable && !narrow && (
        <p className="drive-drop-hint">
          <UploadIcon />
          {t('drive.dropHint')}
        </p>
      )}

      {folder.isPending ? (
        <p className="files-status">{t('common.loading')}</p>
      ) : items.length === 0 ? (
        <p className="files-status">{t(writable ? 'drive.emptyFolder' : 'drive.emptyShared')}</p>
      ) : narrow ? (
        <ul className="files-rows">
          {items.map((item) => (
            <li key={item.id} className="files-row">
              <ItemLink item={item} className="files-row-open" label={t('files.open', { name: item.name })}>
                <ItemName
                  item={item}
                  meta={`${owner ? `${shareText(item)} · ` : ''}${item.folder ? itemMeta(item) : fileTime(item.updatedAt, i18n.language, t)}`}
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
              <th scope="col" className="files-col-name">{t('files.columns.name')}</th>
              {owner && <th scope="col" className="drive-col-share">{t('drive.columns.shared')}</th>}
              <th scope="col" className="drive-col-time">{t('drive.columns.modified')}</th>
              <th scope="col" className="drive-col-size">{t('drive.columns.size')}</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.id} className="files-tr">
                <td>
                  <ItemLink item={item} className="files-open" label={t('files.open', { name: item.name })}>
                    <ItemName item={item} meta={item.folder ? itemMeta(item) : null} />
                  </ItemLink>
                </td>
                {owner && (
                  <td>
                    <span className="files-meta drive-share-cell">
                      {item.shares.length === 0 && !inherited ? <LockIcon /> : <UsersIcon />}
                      <span className="name-clip">{shareText(item)}</span>
                    </span>
                  </td>
                )}
                <td>
                  <span className="files-meta drive-time">{fileTime(item.updatedAt, i18n.language, t)}</span>
                </td>
                <td className="files-time-cell">
                  <span className="files-time">{item.folder ? '—' : formatSize(item.size, i18n.language)}</span>
                  <span className="files-actions">
                    {owner && (
                      <button type="button" className="files-act" aria-label={t('drive.shareItem', { name: item.name })} title={t('drive.share')} onClick={() => setPending({ kind: 'share', item })}>
                        <UsersIcon />
                      </button>
                    )}
                    {!item.folder && (
                      <>
                        <button type="button" className="files-act" aria-label={t('drive.sendItem', { name: item.name })} title={t('drive.sendToChat')} onClick={() => setPending({ kind: 'send', item })}>
                          <SendIcon />
                        </button>
                        <a className="files-act" href={driveContentUrl(item.id, true)} download={item.name} aria-label={t('files.download')} title={t('files.download')}>
                          <DownloadIcon />
                        </a>
                      </>
                    )}
                    {(writable || !item.folder) && (
                      <button type="button" className="files-act" aria-label={t('drive.moreFor', { name: item.name })} title={t('drive.more')} onClick={(e) => openMenu(item, e)}>
                        <MoreIcon />
                      </button>
                    )}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {menu && !narrow && (
        <ConvoMenu x={menu.x} y={menu.y} alignRight label={t('drive.moreFor', { name: menu.item.name })} items={actionsFor(menu.item)} onClose={() => setMenu(null)} />
      )}
      {narrow && (
        <ActionSheet item={menu?.item ?? null} items={menu ? actionsFor(menu.item) : []} onClose={() => setMenu(null)} />
      )}
      <PendingDialogs pending={pending} setPending={setPending} parentId={folderId} />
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
  const list = shared.data ?? []
  const by = (name?: string | null) => name ?? t('chat.formerMember')
  return (
    <section className="files-browser" aria-labelledby="drive-shared-title">
      <div className="files-toolbar">
        <h1 id="drive-shared-title" className="files-heading">{t('drive.sharedWithMe')}</h1>
      </div>
      <p className="files-meta drive-lead">{t('drive.sharedWithMeLead')}</p>
      {shared.isError ? (
        <ErrorNotice error={shared.error} />
      ) : shared.isPending ? (
        <p className="files-status">{t('common.loading')}</p>
      ) : list.length === 0 ? (
        <p className="files-status">{t('drive.emptySharedWithMe')}</p>
      ) : narrow ? (
        <ul className="files-rows">
          {list.map((s) => (
            <li key={s.item.id} className="files-row">
              <ItemLink item={s.item} className="files-row-open" label={t('files.open', { name: s.item.name })}>
                <ItemName item={s.item} meta={`${by(s.sharedByName)} · ${t(`drive.roles.${s.role}`)} · ${fileTime(s.sharedAt, i18n.language, t)}`} />
              </ItemLink>
              {!s.item.folder && (
                <button type="button" className="files-act" aria-label={t('drive.sendItem', { name: s.item.name })} onClick={() => setPending({ kind: 'send', item: s.item })}>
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
                  <ItemLink item={s.item} className="files-open" label={t('files.open', { name: s.item.name })}>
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
                      <button type="button" className="files-act" aria-label={t('drive.sendItem', { name: s.item.name })} title={t('drive.sendToChat')} onClick={() => setPending({ kind: 'send', item: s.item })}>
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
  const where = (location?: string | null) => (location ? `${t('drive.mine')} › ${location}` : t('drive.mine'))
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
        <h1 id="drive-trash-title" className="files-heading">{t('drive.trash')}</h1>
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
        <p className="files-status">{t('drive.emptyTrashText')}</p>
      ) : narrow ? (
        <ul className="files-rows">
          {list.map((x) => (
            <li key={x.item.id} className="files-row drive-trash-row">
              <ItemName item={x.item} meta={<>{where(x.location)} · {left(x.expiresAt)}</>} />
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
                  <span className="files-meta name-clip">{where(x.location)}</span>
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
