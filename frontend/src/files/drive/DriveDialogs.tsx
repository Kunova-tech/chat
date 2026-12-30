import { useMutation } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { sendMessage } from '../../api/conversations'
import {
  driveToConversation,
  useChannelLibrary,
  useDriveActions,
  useDriveFolder,
  useShares,
  useShareTargets,
  type DriveItem,
  type ShareRole,
  type ShareTarget,
} from '../../api/drive'
import { ConversationAvatar } from '../../chat/ConversationAvatar'
import { useSendTargets } from '../../chat/sendTargets'
import { uuid } from '../../lib/uuid'
import { PersonAvatar } from '../../chat/PersonAvatar'
import { Button } from '../../ui/Button'
import { Dialog } from '../../ui/Dialog'
import { ErrorNotice } from '../../ui/ErrorNotice'
import { TextField } from '../../ui/Field'
import { SelectMenu } from '../../ui/SelectMenu'
import { BuildingIcon, CheckIcon, ChevronRightIcon, CloseIcon, FolderIcon, HashIcon, HomeIcon, UsersIcon } from '../../ui/icons'

/** 新建文件夹、改名：一个输入框。改文件名时先选中扩展名前面的部分 */
export function NameDialog({
  title,
  initial = '',
  submitLabel,
  onSubmit,
  onClose,
}: {
  title: string
  initial?: string
  submitLabel: string
  onSubmit: (name: string) => Promise<unknown>
  onClose: () => void
}) {
  const { t } = useTranslation()
  const [name, setName] = useState(initial)
  const save = useMutation({ mutationFn: () => onSubmit(name.trim()), onSuccess: onClose })
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (name.trim()) save.mutate()
  }
  return (
    <Dialog open title={title} onClose={onClose}>
      <form className="dialog-form" onSubmit={submit}>
        <TextField
          label={t('drive.name')}
          value={name}
          maxLength={200}
          autoFocus
          onFocus={(e) => {
            const dot = initial.lastIndexOf('.')
            e.currentTarget.setSelectionRange(0, dot > 0 ? dot : initial.length)
          }}
          onChange={(e) => setName(e.target.value)}
        />
        <ErrorNotice error={save.error} />
        <div className="dialog-actions">
          <Button type="button" variant="quiet" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" disabled={!name.trim()} busy={save.isPending}>
            {submitLabel}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

/**
 * 移动到：从最上层一层层点进去选文件夹（不能选要移动的文件夹和它们里面的）。
 * 个人网盘的从「我的文件」开始；频道文件库的从这个频道的库开始（不能移出频道）
 */
export function MoveDialog({ items, onClose }: { items: DriveItem[]; onClose: () => void }) {
  const { t } = useTranslation()
  const channelId = items[0]?.channelId ?? null
  const [at, setAt] = useState<string | null>(null)
  const personal = useDriveFolder(at, !channelId || at !== null)
  const channel = useChannelLibrary(channelId && at === null ? channelId : null)
  const folder = channelId && at === null ? channel : personal
  const { move } = useDriveActions()
  const moving = new Set(items.map((i) => i.id))
  const folders = (folder.data?.items ?? []).filter((i) => i.folder && !moving.has(i.id))
  const here = items.every((i) => at === (i.parentId ?? null))
  const run = useMutation({
    mutationFn: async () => {
      for (const i of items) {
        if ((i.parentId ?? null) !== at) await move.mutateAsync({ id: i.id, parentId: at })
      }
    },
    onSuccess: onClose,
  })
  const title = items.length === 1 ? t('drive.moveTitle', { name: items[0].name }) : t('drive.moveMany', { count: items.length })
  return (
    <Dialog
      open
      title={title}
      onClose={onClose}
      actions={
        <>
          <Button variant="quiet" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button disabled={here} busy={run.isPending} onClick={() => run.mutate()}>
            {t('drive.moveHere')}
          </Button>
        </>
      }
    >
      <nav className="drive-crumbs" aria-label={t('drive.path')}>
        <button type="button" className="drive-crumb" onClick={() => setAt(null)}>
          {channelId ? <HashIcon /> : <HomeIcon />}
          {channelId ? (folder.data?.channel?.name ?? t('drive.channelFiles')) : t('drive.mine')}
        </button>
        {(folder.data?.path ?? []).map((c) => (
          <span key={c.id} className="drive-crumb-step">
            <ChevronRightIcon />
            <button type="button" className="drive-crumb" onClick={() => setAt(c.id)}>
              {c.name}
            </button>
          </span>
        ))}
      </nav>
      {!folder.isPending && folders.length === 0 && <p className="dialog-text">{t('drive.noSubfolders')}</p>}
      <ul className="pick-list">
        {folders.map((f) => (
          <li key={f.id}>
            <button type="button" className="pick-row" onClick={() => setAt(f.id)}>
              <span className="pick-icon" aria-hidden="true">
                <FolderIcon width={16} height={16} />
              </span>
              <span className="pick-text">
                <span className="pick-name name-clip">{f.name}</span>
              </span>
              <ChevronRightIcon width={16} height={16} />
            </button>
          </li>
        ))}
      </ul>
      <ErrorNotice error={run.error} />
    </Dialog>
  )
}

const targetKey = (x: Pick<ShareTarget, 'type' | 'id'>) => `${x.type}:${x.id}`

function TargetIcon({ target }: { target: ShareTarget }) {
  if (target.type === 'user') return <PersonAvatar name={target.name} userId={target.id} src={target.avatarUrl} size={32} />
  return (
    <span className="pick-icon drive-group-icon" aria-hidden="true">
      {target.type === 'department' ? <BuildingIcon width={16} height={16} /> : <UsersIcon width={16} height={16} />}
    </span>
  )
}

/**
 * 分享：只能给公司里的同事、部门和自己在的团队，「可以查看」或「可以编辑」。
 * 分享文件夹等于里面的都分享了。勾上「通知他们」时，新加的人会在「动态」里看到一条
 */
export function ShareDialog({ item, onClose, onSendToChat }: { item: DriveItem; onClose: () => void; onSendToChat?: () => void }) {
  const { t } = useTranslation()
  const current = useShares(item.id)
  const [edits, setEdits] = useState<ShareTarget[] | null>(null)
  const list = edits ?? current.data ?? []
  const [typed, setTyped] = useState('')
  const [role, setRole] = useState<ShareRole>('viewer')
  const [notify, setNotify] = useState(true)
  const found = useShareTargets(typed.trim())
  const { share } = useDriveActions()
  const taken = new Set(list.map(targetKey))
  const options = typed.trim()
    ? [...(found.data?.people ?? []), ...(found.data?.departments ?? []), ...(found.data?.teams ?? [])].filter((x) => !taken.has(targetKey(x)))
    : []
  const roleOptions = [
    { value: 'viewer' as const, label: t('drive.roles.viewer') },
    { value: 'editor' as const, label: t('drive.roles.editor') },
  ]
  const add = (x: ShareTarget) => {
    setEdits([...list, { ...x, role }])
    setTyped('')
  }
  const kind = (x: ShareTarget) => (x.type === 'user' ? t('drive.kinds.user') : x.type === 'department' ? t('drive.kinds.department') : t('drive.kinds.team'))
  const save = () =>
    share.mutate(
      { id: item.id, entries: list.map((x) => ({ type: x.type, id: x.id, role: x.role ?? 'viewer' })), notify },
      { onSuccess: onClose },
    )
  return (
    <Dialog
      open
      wide
      title={t('drive.shareTitle', { name: item.name })}
      onClose={onClose}
      actions={
        <>
          {onSendToChat && !item.folder && (
            <Button variant="quiet" onClick={onSendToChat}>
              {t('drive.sendToChatEllipsis')}
            </Button>
          )}
          <Button busy={share.isPending} disabled={edits === null && !current.data} onClick={save}>
            {t('drive.done')}
          </Button>
        </>
      }
    >
      <p className="dialog-text">{t(item.folder ? 'drive.shareLeadFolder' : 'drive.shareLead')}</p>
      <div className="drive-share-add">
        <TextField
          label={t('drive.shareSearch')}
          type="search"
          value={typed}
          autoFocus
          maxLength={100}
          onChange={(e) => setTyped(e.target.value)}
        />
        <SelectMenu value={role} options={roleOptions} onChange={setRole} label={t('drive.newRole')} className="drive-role" />
      </div>
      {options.length > 0 && (
        <ul className="pick-list drive-share-results" aria-label={t('drive.shareResults')}>
          {options.map((x) => (
            <li key={targetKey(x)}>
              <button type="button" className="pick-row pick-person" onClick={() => add(x)}>
                <TargetIcon target={x} />
                <span className="pick-text">
                  <span className="pick-name name-clip">{x.name}</span>
                  <span className="pick-meta">{kind(x)}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {typed.trim() && !found.isFetching && options.length === 0 && <p className="dialog-text">{t('drive.shareNone')}</p>}
      <h3 className="drive-share-cap">{t('drive.withAccess')}</h3>
      {list.length === 0 ? (
        <p className="dialog-text">{t('drive.onlyYouLong')}</p>
      ) : (
        <ul className="drive-share-list">
          {list.map((x) => (
            <li key={targetKey(x)} className="drive-share-row">
              <TargetIcon target={x} />
              <span className="pick-text">
                <span className="pick-name name-clip">{x.name}</span>
                <span className="pick-meta">{kind(x)}</span>
              </span>
              <SelectMenu
                value={x.role ?? 'viewer'}
                options={roleOptions}
                label={t('drive.changeRole', { name: x.name })}
                onChange={(r) => setEdits(list.map((y) => (targetKey(y) === targetKey(x) ? { ...y, role: r } : y)))}
              />
              <button
                type="button"
                className="icon-button"
                aria-label={t('drive.unshare', { name: x.name })}
                title={t('drive.unshare', { name: x.name })}
                onClick={() => setEdits(list.filter((y) => targetKey(y) !== targetKey(x)))}
              >
                <CloseIcon />
              </button>
            </li>
          ))}
        </ul>
      )}
      <label className="drive-notify">
        <input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} />
        {t('drive.notify')}
      </label>
      <p className="dialog-text drive-link-note">{t('drive.linkNote')}</p>
      <ErrorNotice error={current.error ?? share.error} />
    </Dialog>
  )
}

/** 发到聊天：选几个聊天或频道（最多 10 个），每个发一条带这个文件的消息 */
/** 一条消息最多带几个附件（和聊天里一样） */
const PER_MESSAGE = 10

/** 发到聊天：选几个聊天或频道，每处发一条带这些文件的消息（多于 10 个分几条发） */
export function SendToChatDialog({ items, onClose }: { items: DriveItem[]; onClose: (sent: number) => void }) {
  const { t } = useTranslation()
  const { me, chatPeople, targets, loading } = useSendTargets()
  const [query, setQuery] = useState('')
  const [picked, setPicked] = useState<string[]>([])
  const files = items.filter((i) => !i.folder)
  const send = useMutation({
    mutationFn: async (ids: string[]) => {
      for (const id of ids) {
        for (let i = 0; i < files.length; i += PER_MESSAGE) {
          const attachmentIds: string[] = []
          for (const f of files.slice(i, i + PER_MESSAGE)) attachmentIds.push((await driveToConversation(f.id, id)).id)
          await sendMessage(id, uuid(), { body: '', attachmentIds })
        }
      }
    },
    onSuccess: (_, ids) => onClose(ids.length),
  })
  const title = files.length === 1 ? t('drive.sendTitle', { name: files[0].name }) : t('drive.sendMany', { count: files.length })
  const needle = query.trim().toLowerCase()
  const shown = needle ? targets.filter((x) => `${x.title} ${x.place ?? ''}`.toLowerCase().includes(needle)) : targets
  const toggle = (id: string) => setPicked((l) => (l.includes(id) ? l.filter((x) => x !== id) : l.length >= 10 ? l : [...l, id]))
  return (
    <Dialog
      open
      title={title}
      onClose={() => onClose(0)}
      actions={
        <>
          <Button variant="quiet" onClick={() => onClose(0)}>
            {t('common.cancel')}
          </Button>
          <Button disabled={picked.length === 0} busy={send.isPending} onClick={() => send.mutate(picked)}>
            {t('drive.sendSubmit', { count: picked.length })}
          </Button>
        </>
      }
    >
      <TextField label={t('chat.forwardSearch')} type="search" value={query} autoFocus maxLength={100} onChange={(e) => setQuery(e.target.value)} />
      {!loading && shown.length === 0 && <p className="dialog-text">{t('chat.forwardNone')}</p>}
      <ul className="pick-list" aria-label={title}>
        {shown.map(({ conversation: c, title, place }) => {
          const selected = picked.includes(c.id)
          return (
            <li key={c.id}>
              <button type="button" className={`pick-row pick-person${selected ? ' is-picked' : ''}`} aria-pressed={selected} onClick={() => toggle(c.id)}>
                {c.type === 'channel' ? (
                  <span className="pick-icon" aria-hidden="true">
                    <HashIcon width={16} height={16} />
                  </span>
                ) : (
                  <ConversationAvatar conversation={c} members={chatPeople} meId={me.id} title={title} size={32} />
                )}
                <span className="pick-text">
                  <span className="pick-name name-clip">{title}</span>
                  {place && <span className="pick-meta name-clip">{place}</span>}
                </span>
                <span className="pick-check" aria-hidden="true">
                  {selected && <CheckIcon width={14} height={14} />}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
      <ErrorNotice error={send.error} />
    </Dialog>
  )
}

/** 确认一件不能撤回的事（永久删除、清空回收站） */
export function ConfirmDialog({
  title,
  text,
  confirmLabel,
  onConfirm,
  onClose,
}: {
  title: string
  text: string
  confirmLabel: string
  onConfirm: () => Promise<unknown>
  onClose: () => void
}) {
  const { t } = useTranslation()
  const run = useMutation({ mutationFn: onConfirm, onSuccess: onClose })
  return (
    <Dialog
      open
      title={title}
      onClose={onClose}
      actions={
        <>
          <Button variant="quiet" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button variant="danger" busy={run.isPending} onClick={() => run.mutate()}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <p className="dialog-text">{text}</p>
      <ErrorNotice error={run.error} />
    </Dialog>
  )
}
