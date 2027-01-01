import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import {
  createCompanyPack,
  deleteCompanyPack,
  refreshStickers,
  reorderCompanyPacks,
  setPackHidden,
  updateCompanyPack,
  useAudienceOptions,
  type CompanyPack,
} from '../api/stickers'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import { TextField } from '../ui/Field'
import { ArrowDownIcon, ArrowUpIcon } from '../ui/icons'
import { stickerError } from './stickerText'
import { stickerView } from './stickerView'

// 公司贴纸包的几个弹窗（ADR-0032）：新建、改名、删除（编辑和管理员），显示 / 隐藏和排顺序。

/** 新建公司包（pack 不给）或给它改名。新建的是草稿，建好返回新包的 id。打开时才挂上（名字从 pack 来） */
export function PackNameDialog({ open, pack, onClose, onDone }: {
  open: boolean
  pack?: CompanyPack
  onClose: () => void
  onDone: (created?: string) => void
}) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const [name, setName] = useState(pack?.name ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)

  async function save() {
    setBusy(true)
    setError(null)
    try {
      const created = pack ? await updateCompanyPack(pack.id, { name: name.trim() }) : await createCompanyPack(name.trim())
      await refreshStickers(client)
      onDone(pack ? undefined : created.id)
    } catch (e) {
      setError(e)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open={open}
      title={pack ? t('stickers.renameTitle') : t('stickers.newPackTitle')}
      onClose={onClose}
      actions={
        <>
          <Button variant="quiet" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button busy={busy} disabled={name.trim() === ''} onClick={() => void save()}>
            {pack ? t('chat.save') : t('stickers.create')}
          </Button>
        </>
      }
    >
      <TextField label={t('stickers.packName')} value={name} maxLength={64} placeholder={t('stickers.packNamePlaceholder')}
        hint={pack ? undefined : t('stickers.newPackHint')} onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && name.trim() !== '' && !busy) void save()
        }} />
      <ErrorNotice error={error} />
    </Dialog>
  )
}

/** 删公司包：全公司的面板里都没了，发出去的、大家收藏的照样在 */
export function DeletePackDialog({ open, pack, onClose, onDeleted }: {
  open: boolean
  pack?: CompanyPack
  onClose: () => void
  onDeleted: (stickerIds: string[]) => void
}) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  return (
    <Dialog
      open={open && pack !== undefined}
      title={t('stickers.deletePackTitle')}
      onClose={onClose}
      actions={
        <>
          <Button variant="quiet" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button variant="danger" busy={busy} onClick={async () => {
            if (!pack) return
            setBusy(true)
            setError(null)
            try {
              await deleteCompanyPack(pack.id)
              await refreshStickers(client)
              onDeleted(pack.stickers.map((s) => s.id))
            } catch (e) {
              setError(e)
            } finally {
              setBusy(false)
            }
          }}>
            {t('stickers.deletePack')}
          </Button>
        </>
      }
    >
      <p className="dialog-text">{t('stickers.deletePackBody', { name: pack?.name ?? '' })}</p>
      <ErrorNotice error={error} />
    </Dialog>
  )
}

/**
 * 齿轮：公司贴纸包的列表。每个人都能把发布了的包在自己面板里显示或隐藏；
 * 编辑和管理员还能上下挪包的顺序（全公司一样），草稿也在列表里。
 */
export function CompanyPacksDialog({ open, packs, canEdit, onClose }: {
  open: boolean
  packs: CompanyPack[]
  canEdit: boolean
  onClose: () => void
}) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)

  async function run(work: () => Promise<unknown>) {
    setBusy(true)
    setNote(null)
    try {
      await work()
    } catch (e) {
      setNote(stickerError(e, t))
    } finally {
      await refreshStickers(client)
      setBusy(false)
    }
  }

  function move(i: number, step: -1 | 1) {
    const ids = packs.map((p) => p.id)
    const j = i + step
    ;[ids[i], ids[j]] = [ids[j], ids[i]]
    void run(() => reorderCompanyPacks(ids))
  }

  return (
    <Dialog
      open={open}
      title={t('stickers.companyPacks')}
      onClose={onClose}
      actions={<Button onClick={onClose}>{t('common.close')}</Button>}
    >
      <p className="field-hint">{canEdit ? t('stickers.companyPacksEditorHint') : t('stickers.companyPacksHint')}</p>
      {packs.length === 0 ? (
        <p className="field-hint">{t('stickers.noCompanyPacks')}</p>
      ) : (
        <ul className="sticker-pack-list">
          {packs.map((p, i) => (
            <li key={p.id} className="sticker-pack-row">
              <span className="sticker-pack-row-icon"><PackIcon pack={p} /></span>
              <span className="sticker-pack-row-text">
                <span className="sticker-pack-row-name">{p.name}</span>
                <span className="field-hint">
                  {p.published ? t('stickers.count', { count: p.stickers.length }) : t('stickers.draftHint')}
                </span>
              </span>
              {canEdit && (
                <>
                  <button type="button" className="icon-button icon-button-small" aria-label={t('stickers.moveUp')} title={t('stickers.moveUp')}
                    disabled={busy || i === 0} onClick={() => move(i, -1)}>
                    <ArrowUpIcon />
                  </button>
                  <button type="button" className="icon-button icon-button-small" aria-label={t('stickers.moveDown')} title={t('stickers.moveDown')}
                    disabled={busy || i === packs.length - 1} onClick={() => move(i, 1)}>
                    <ArrowDownIcon />
                  </button>
                </>
              )}
              {p.published && (
                <label className="sticker-pack-show">
                  <input type="checkbox" role="switch" className="switch" checked={!p.hidden} disabled={busy}
                    aria-label={t('stickers.showPack', { name: p.name })}
                    onChange={(e) => void run(() => setPackHidden(p.id, !e.target.checked))} />
                </label>
              )}
            </li>
          ))}
        </ul>
      )}
      {note && <p className="notice notice-error" role="alert">{note}</p>}
    </Dialog>
  )
}


/** 包的图标：第一张贴纸；空包是名字的第一个字 */
export function PackIcon({ pack }: { pack: CompanyPack }) {
  const first = pack.stickers[0]
  if (first) return <img className="sticker-pack-icon" src={stickerView(first.url, 'panel')} alt="" draggable={false} />
  return (
    <span className="sticker-pack-letter" aria-hidden="true">
      {[...pack.name][0] ?? '?'}
    </span>
  )
}

/**
 * 编辑选这个公司包「谁能用」：全公司，或者勾选的人、部门、团队（部门和团队按当前成员算，后来进去的人自动能用）。
 * 没选上的人面板里没有这个包，看到别人发的照样能看、能收藏那一张。编辑和管理员什么包都看得到。打开时才挂上（勾选从 pack 来）
 */
export function AudienceDialog({ open, pack, onClose }: { open: boolean; pack: CompanyPack; onClose: () => void }) {
  const { t, i18n } = useTranslation()
  const client = useQueryClient()
  const options = useAudienceOptions(open)
  const [everyone, setEveryone] = useState(pack.everyone)
  const [users, setUsers] = useState<ReadonlySet<string>>(() => new Set(pack.audience?.userIds ?? []))
  const [departments, setDepartments] = useState<ReadonlySet<string>>(() => new Set(pack.audience?.departmentIds ?? []))
  const [teams, setTeams] = useState<ReadonlySet<string>>(() => new Set(pack.audience?.teamIds ?? []))
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)

  const zh = i18n.language.startsWith('zh')
  const deptName = (d: { nameZh: string | null; nameEn: string | null }) => (zh ? d.nameZh || d.nameEn : d.nameEn || d.nameZh) ?? ''
  const q = query.trim().toLowerCase()
  const match = (name: string) => q === '' || name.toLowerCase().includes(q)
  const data = options.data
  const flip = (set: ReadonlySet<string>, id: string, apply: (next: ReadonlySet<string>) => void) => {
    const next = new Set(set)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    apply(next)
  }

  async function save() {
    setBusy(true)
    setError(null)
    try {
      await updateCompanyPack(pack.id, everyone ? { everyone: true }
        : { everyone: false, audience: { userIds: [...users], departmentIds: [...departments], teamIds: [...teams] } })
      await refreshStickers(client)
      onClose()
    } catch (e) {
      setError(e)
    } finally {
      setBusy(false)
    }
  }

  const nobody = !everyone && users.size + departments.size + teams.size === 0
  return (
    <Dialog
      open={open}
      title={t('stickers.audienceTitle', { name: pack.name })}
      onClose={onClose}
      className="sticker-audience-dialog"
      actions={
        <>
          <Button variant="quiet" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button busy={busy} onClick={() => void save()}>
            {t('chat.save')}
          </Button>
        </>
      }
    >
      <div className="sticker-audience-choice" role="radiogroup" aria-label={t('stickers.audience')}>
        <label>
          <input type="radio" name="sticker-audience" checked={everyone} onChange={() => setEveryone(true)} />
          <span>{t('stickers.audienceEveryone')}</span>
        </label>
        <label>
          <input type="radio" name="sticker-audience" checked={!everyone} onChange={() => setEveryone(false)} />
          <span>{t('stickers.audienceChosen')}</span>
        </label>
      </div>
      {!everyone && (
        <>
          <p className="field-hint">
            {t('stickers.audienceSummary', { people: users.size, departments: departments.size, teams: teams.size })}
          </p>
          {nobody && <p className="field-hint">{t('stickers.audienceNobody')}</p>}
          <TextField label={t('stickers.audienceSearch')} value={query} onChange={(e) => setQuery(e.target.value)} />
          {!data ? (
            options.error ? <ErrorNotice error={options.error} /> : <p className="field-hint">{t('common.loading')}</p>
          ) : (
            <div className="sticker-audience-lists">
              <AudienceGroup title={t('stickers.audienceDepartments')}
                items={data.departments.map((d) => ({ id: d.id, name: deptName(d) })).filter((d) => match(d.name))}
                chosen={departments} onToggle={(id) => flip(departments, id, setDepartments)} />
              <AudienceGroup title={t('stickers.audienceTeams')} items={data.teams.filter((x) => match(x.name))}
                chosen={teams} onToggle={(id) => flip(teams, id, setTeams)} />
              <AudienceGroup title={t('stickers.audiencePeople')}
                items={data.people.map((p) => ({ id: p.id, name: p.displayName })).filter((p) => match(p.name))}
                chosen={users} onToggle={(id) => flip(users, id, setUsers)} />
            </div>
          )}
        </>
      )}
      <ErrorNotice error={error} />
    </Dialog>
  )
}

function AudienceGroup({ title, items, chosen, onToggle }: {
  title: string
  items: { id: string; name: string }[]
  chosen: ReadonlySet<string>
  onToggle: (id: string) => void
}) {
  if (items.length === 0) return null
  return (
    <fieldset className="sticker-audience-group">
      <legend>{title}</legend>
      {items.map((item) => (
        <label key={item.id} className="sticker-audience-item">
          <input type="checkbox" checked={chosen.has(item.id)} onChange={() => onToggle(item.id)} />
          <span>{item.name}</span>
        </label>
      ))}
    </fieldset>
  )
}
