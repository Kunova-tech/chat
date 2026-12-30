import { useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useMatch, useNavigate } from 'react-router'
import { useNow } from '../../calendar/useNow'
import { channelLibraryKey, type DriveFolder, driveFolderKey, driveKey, uploadToDrive, useDriveActions, useDriveFolder } from '../../api/drive'
import { formatSize } from '../../api/files'
import { ConvoMenu } from '../../chat/ConvoMenu'
import { CheckIcon, ChevronDownIcon, CloseIcon, FolderIcon, PlusIcon, UndoIcon, UploadIcon } from '../../ui/icons'
import { driveFilePath, openApart, opensApart } from '../apart'
import { NEW_FILE_KINDS, NEW_FILE_TYPE, useCanCreateFiles, type NewFileKind } from '../newFile'
import { NewFileDialog } from '../NewFileDialog'
import { FileBadgeIcon } from '../parts'
import { DriveItemPreview } from './DriveItemPreview'
import { NameDialog } from './DriveDialogs'
import { clearFinishedUploads, enqueueUploads, fromInput, retryUpload, useUploads } from './uploads'

/**
 * 新的东西放哪：正在看的文件夹（我能编辑的话）、正在看的频道文件库，不然放我的最上层。
 * 放到我的最上层时如果不在「我的文件」里，传完跳过去看
 */
function useTarget(): { parentId: string | null; channelId: string | null } {
  const match = useMatch('/files/drive/:folderId')
  const channel = useMatch('/files/channel/:channelId')
  const folderId = match?.params.folderId ?? null
  const folder = useDriveFolder(folderId, folderId !== null)
  const writable = folderId !== null && folder.data !== undefined && folder.data.role !== 'viewer'
  return { parentId: writable ? folderId : null, channelId: channel?.params.channelId ?? null }
}

/** 「新建或上传」：电脑上是左栏最上面的按钮，手机上是右下角的 + */
export function NewMenu({ floating = false }: { floating?: boolean }) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const navigate = useNavigate()
  const driveMatch = useMatch('/files/drive/*')
  const channelMatch = useMatch('/files/channel/*')
  const inDrive = driveMatch !== null || channelMatch !== null
  const target = useTarget()
  const { createFolder } = useDriveActions()
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const [naming, setNaming] = useState(false)
  // 新建表格、文档、演示（ADR-0041）：放进现在的文件夹，建好就打开编辑器
  const canCreate = useCanCreateFiles()
  const [newFile, setNewFile] = useState<NewFileKind | null>(null)
  const [created, setCreated] = useState<string | null>(null)
  const files = useRef<HTMLInputElement>(null)
  const folder = useRef<HTMLInputElement>(null)

  const start = (list: FileList | null) => {
    const picked = fromInput(list)
    if (picked.length === 0) return
    // 那个文件夹里现在有的（看过的话在缓存里），同名的要问传成新版本还是另存一份
    const key = target.parentId || !target.channelId ? driveFolderKey(target.parentId) : channelLibraryKey(target.channelId)
    const existing = client.getQueryData<DriveFolder>(key)?.items
    enqueueUploads(picked, target.parentId, () => void client.invalidateQueries({ queryKey: driveKey }), target.channelId, existing)
    if (!inDrive) navigate('/files/drive')
  }

  return (
    <>
      <button
        type="button"
        className={floating ? 'drive-fab' : 'btn btn-primary btn-block drive-new'}
        aria-label={floating ? t('drive.new') : undefined}
        aria-haspopup="menu"
        aria-expanded={menu !== null}
        onClick={(e) => {
          const box = e.currentTarget.getBoundingClientRect()
          setMenu(floating ? { x: box.right, y: box.top - 10 } : { x: box.left, y: box.bottom + 6 })
        }}
      >
        <PlusIcon />
        {!floating && t('drive.new')}
      </button>
      {menu && (
        <ConvoMenu
          x={menu.x}
          y={menu.y}
          alignRight={floating}
          above={floating}
          label={t('drive.new')}
          className="new-file-menu"
          onClose={() => setMenu(null)}
          items={[
            ...(canCreate ? NEW_FILE_KINDS.map((kind) => ({
              key: kind, label: t(`newFile.title.${kind}`), icon: <FileBadgeIcon file={{ fileName: `a.${kind}`, mimeType: NEW_FILE_TYPE[kind] }} />,
              onSelect: () => setNewFile(kind),
            })) : []),
            { key: 'folder', label: t('drive.newFolder'), icon: <FolderIcon />, separated: canCreate, onSelect: () => setNaming(true) },
            { key: 'files', label: t('drive.uploadFiles'), icon: <UploadIcon />, separated: true, onSelect: () => files.current?.click() },
            { key: 'dir', label: t('drive.uploadFolder'), icon: <UploadIcon />, onSelect: () => folder.current?.click() },
          ]}
        />
      )}
      <input
        ref={files}
        type="file"
        multiple
        hidden
        data-testid="drive-file-input"
        onChange={(e) => {
          start(e.target.files)
          e.target.value = ''
        }}
      />
      <input
        ref={folder}
        type="file"
        hidden
        // 选整个文件夹；React 不认识这个属性名，用小写原样传
        {...{ webkitdirectory: '' }}
        onChange={(e) => {
          start(e.target.files)
          e.target.value = ''
        }}
      />
      {newFile && (
        <NewFileDialog kind={newFile} submitLabel={t('newFile.create')} onClose={() => setNewFile(null)}
          onCreate={async (file) => {
            const item = await uploadToDrive(file, target.parentId, null, () => undefined, undefined, target.channelId)
            void client.invalidateQueries({ queryKey: driveKey })
            if (!inDrive) navigate('/files/drive')
            // 浏览器只让刚点过、按过之后开新标签页：传得慢、过了几秒的就在这一页打开
            if (opensApart(item) && navigator.userActivation?.isActive) openApart(driveFilePath(item.id))
            else setCreated(item.id)
          }} />
      )}
      {created && <DriveItemPreview itemId={created} onClose={() => setCreated(null)} />}
      {naming && (
        <NameDialog
          title={t('drive.newFolder')}
          submitLabel={t('drive.create')}
          onSubmit={async (name) => {
            const created = await createFolder.mutateAsync({ parentId: target.parentId, channelId: target.channelId, name })
            if (!inDrive) navigate(`/files/drive${created.parentId ? `/${created.parentId}` : ''}`)
          }}
          onClose={() => setNaming(false)}
        />
      )}
    </>
  )
}

/** 右下角的上传面板：正在传几个、大概还剩多久，每个文件一条进度；失败的可以重试 */
export function UploadPanel() {
  const { t, i18n } = useTranslation()
  const uploads = useUploads()
  // 进度一变就重新渲染，每秒再刷新一次，「还剩几分钟」够准了
  const now = useNow(1000)
  const [collapsed, setCollapsed] = useState(false)
  if (uploads.length === 0) return null
  const active = uploads.filter((u) => u.state === 'uploading' || u.state === 'queued')
  const failed = uploads.filter((u) => u.state === 'failed').length
  // 按已经传了的速度估还剩多久
  const startedAt = Math.min(...uploads.filter((u) => u.startedAt).map((u) => u.startedAt!))
  const doneBytes = uploads.reduce((n, u) => n + (u.state === 'done' ? u.size : u.size * u.progress), 0)
  const elapsed = (now - startedAt) / 1000
  const remainingBytes = active.reduce((n, u) => n + u.size * (1 - u.progress), 0)
  const minutes = elapsed > 2 && doneBytes > 0 ? Math.max(1, Math.round((remainingBytes / (doneBytes / elapsed)) / 60)) : null
  const title =
    active.length > 0
      ? minutes
        ? t('drive.uploadingLeft', { count: active.length, minutes })
        : t('drive.uploading', { count: active.length })
      : failed > 0
        ? t('drive.uploadFailedCount', { count: failed })
        : t('drive.uploadedCount', { count: uploads.length })
  return (
    <section className="drive-uploads" aria-label={t('drive.uploads')}>
      <div className="drive-uploads-head">
        <p role="status" className="drive-uploads-title">
          {title}
        </p>
        <button
          type="button"
          className="files-act"
          aria-expanded={!collapsed}
          aria-label={t(collapsed ? 'drive.expand' : 'drive.collapse')}
          onClick={() => setCollapsed(!collapsed)}
        >
          <ChevronDownIcon style={collapsed ? { transform: 'rotate(180deg)' } : undefined} />
        </button>
        {active.length === 0 && (
          <button type="button" className="files-act" aria-label={t('common.close')} onClick={clearFinishedUploads}>
            <CloseIcon />
          </button>
        )}
      </div>
      {!collapsed && (
        <ul className="drive-uploads-list">
          {uploads.map((u) => (
            <li key={u.id} className="drive-upload">
              <FileBadgeIcon file={{ mimeType: u.file.type, fileName: u.name }} />
              <span className="drive-upload-text">
                <span className="name-clip" title={u.path ?? u.name}>
                  {u.name}
                </span>
                {u.state === 'uploading' ? (
                  <span className="drive-bar">
                    <i style={{ width: `${Math.round(u.progress * 100)}%` }} />
                  </span>
                ) : (
                  <span className={`files-meta${u.state === 'failed' ? ' drive-upload-error' : ''}`}>
                    {u.state === 'queued'
                      ? t('drive.queued', { size: formatSize(u.size, i18n.language) })
                      : u.state === 'failed'
                        ? t(u.error === 'file_too_large' ? 'drive.tooLarge' : u.error === 'drive_full' ? 'errors.drive_full' : 'drive.uploadFailed')
                        : formatSize(u.size, i18n.language)}
                  </span>
                )}
              </span>
              {u.state === 'uploading' && <span className="files-meta drive-upload-pct">{Math.round(u.progress * 100)}%</span>}
              {u.state === 'done' && <CheckIcon className="drive-upload-done" aria-label={t('drive.uploaded')} role="img" aria-hidden={false} />}
              {u.state === 'failed' && u.error !== 'file_too_large' && (
                <button type="button" className="files-act" aria-label={t('drive.retry', { name: u.name })} onClick={() => retryUpload(u.id)}>
                  <UndoIcon />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
