import { useState } from 'react'
import { usePeople } from '../api/users'
import { useWorkTeam, workApi, type WorkChanged, type WorkItem, type WorkTargets, type WorkTeam } from '../api/work'
import { DateField } from '../calendar/DateField'
import { PersonAvatar } from '../chat/PersonAvatar'
import { errorMessage } from '../lib/errors'
import { Button } from '../ui/Button'
import { addDays } from './rules'
import { useForm, type Save } from './useForm'
import { useUploads } from './useUploads'
import { allLevels, shortName, type WorkText } from './useWorkText'
import { Attach } from './WorkFiles'
import { Frame, LevelField, type FormProps } from './WorkForms'

const NOBODY: WorkTargets = { userIds: [], departmentIds: [] }

/** 选派给谁。名字旁边写着手上有几项。别的部门先收着，按了才出来；谁能派给谁由 AIOS 定，不能派的不在名单里 */
function TargetPicker({ text, team, value, onChange }: { text: WorkText; team: WorkTeam; value: WorkTargets; onChange: (to: WorkTargets) => void }) {
  const { t } = text
  const [more, setMore] = useState(false)
  const faces = new Map(usePeople(Object.values(team.chat)).data?.map((p) => [p.id, p.avatarUrl]))
  const people = new Map(team.people.map((p) => [p.id, p]))
  const flip = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id])
  const groups = [
    ...team.departments.map((d) => ({
      ...d,
      // 交给自己去分没有意义
      heads: d.heads.filter((id) => id !== team.me),
      members: team.people.filter((p) => p.assignable && p.departmentId === d.id),
    })),
    { id: '', name: t('work.noDepartment'), mine: true, heads: [], members: team.people.filter((p) => p.assignable && !p.departmentId) },
  ].filter((g) => g.members.length + g.heads.length > 0).sort((a, b) => Number(b.mine) - Number(a.mine))
  const away = (id: string | null | undefined) => groups.some((g) => g.id === id && !g.mine)
  // 选过别的部门（草稿里带着）就不收着，不然看不到选了谁
  const reaches = value.departmentIds.some(away) || value.userIds.some((id) => away(people.get(id)?.departmentId))
  const own = groups.filter((g) => g.mine)
  const showAll = more || reaches || own.length === 0
  if (groups.length === 0) return <p className="wk-soft">{t('work.nobodyToAssign')}</p>
  return (
    <div className="wk-people">
      {(showAll ? groups : own).map((g) => {
        const ids = g.members.map((p) => p.id)
        const all = ids.length > 0 && ids.every((id) => value.userIds.includes(id))
        const whole = value.departmentIds.includes(g.id)
        return (
          <section key={g.id} aria-label={g.name}>
            <header>
              <b>{g.name}</b>
              {g.heads.length > 0 ? (
                <label>
                  <input type="checkbox" checked={whole}
                    onChange={() => onChange({ userIds: value.userIds.filter((id) => !ids.includes(id)), departmentIds: flip(value.departmentIds, g.id) })} />
                  {t('work.letHeadShare', { name: shortName(people.get(g.heads[0])?.name ?? t('work.theDepartment')) })}
                </label>
              ) : ids.length > 1 && (
                <button type="button" className="wk-quiet"
                  onClick={() => onChange({ ...value, userIds: all ? value.userIds.filter((id) => !ids.includes(id)) : [...new Set([...value.userIds, ...ids])] })}>
                  {t(all ? 'work.chooseNone' : 'work.chooseAll')}
                </button>
              )}
            </header>
            {!whole && g.members.map((p) => (
              <label key={p.id} className="wk-person">
                <input type="checkbox" checked={value.userIds.includes(p.id)} onChange={() => onChange({ ...value, userIds: flip(value.userIds, p.id) })} />
                <PersonAvatar userId={team.chat[p.id] ?? null} name={p.name} size={26} src={faces.get(team.chat[p.id] ?? '')} />
                <span>{p.name}</span>
                <small className={p.late || p.departure ? 'is-bad' : undefined}>
                  {[p.departure && t(`work.going.${p.departure.kind}`), t('work.hasOpen', { count: p.open }), p.late > 0 && t('work.hasLate', { count: p.late })].filter(Boolean).join(' · ')}
                </small>
              </label>
            ))}
          </section>
        )
      })}
      {!showAll && own.length < groups.length && <button type="button" className="wk-quiet" onClick={() => setMore(true)}>{t('work.otherDepartments')}</button>}
      {reaches && <p className="wk-soft">{t('work.otherHeadSees')}</p>}
    </div>
  )
}

/**
 * 派工作（Head 才有）；带着 item 是把派给我部门的那一项分给人，内容已经写好了，只选人。
 * 固定工作、交接、看每个人的记录在 AIOS 做
 */
export function AssignForm({ item, onSave, ...form }: FormProps & {
  item?: WorkItem
  onSave: (run: () => Promise<WorkChanged>, done: (result: WorkChanged) => string) => Save
}) {
  const { text, today } = form
  const { t } = text
  const f = useForm(form.drafts, `assign:${item?.id ?? ''}`, form.onClose)
  const [entity, setEntity] = useState<string | null>(item?.entityId ?? f.draft.entityId ?? null)
  const answer = useWorkTeam(entity)
  const team = answer.data
  const [title, setTitle] = useState(f.draft.title ?? '')
  const [content, setContent] = useState(f.draft.content ?? '')
  const [level, setLevel] = useState(f.draft.priority ?? 'normal')
  const [due, setDue] = useState(f.draft.due ?? addDays(today, 1))
  const [picked, setPicked] = useState(f.draft.to ?? NOBODY)
  const entityId = team?.entityId ?? entity ?? ''
  const uploads = useUploads(entityId, f.draft.files ?? [])
  // 草稿放着的时候有人离开了、部门没了：不算选着
  const to: WorkTargets = team
    ? { userIds: picked.userIds.filter((id) => team.people.some((p) => p.id === id && p.assignable)), departmentIds: picked.departmentIds.filter((id) => team.departments.some((d) => d.id === id)) }
    : picked
  const count = to.userIds.length + to.departmentIds.length
  const levels = allLevels(t, team?.priorities ?? [])
  const priority = !team || levels.some((l) => l.id === level) ? level : 'normal'
  const nameOf = (id: string) => shortName(team?.people.find((p) => p.id === id)?.name ?? t('work.someone'))
  const names = [
    ...(to.userIds.length === 1 ? [nameOf(to.userIds[0])] : to.userIds.length ? [t('work.people', { count: to.userIds.length })] : []),
    ...to.departmentIds.map((id) => team?.departments.find((d) => d.id === id)?.name ?? t('work.theDepartment')),
  ].join(t('work.listSeparator'))

  const send = () => {
    if (!item && !title.trim()) return f.setNeed(t('work.need.title'))
    if (!item && due < today) return f.setNeed(t('errors.work_due_past'))
    if (!team) return f.setNeed(t('work.need.people'))
    if (count === 0) return f.setNeed(t('work.need.people'))
    if (uploads.sending) return f.setNeed(t('work.need.upload'))
    const what = item?.title ?? title.trim()
    const run = () => (item
      ? workApi.share(item.id, to)
      : workApi.give(entityId, { title: what, content: content.trim(), priority, due, fileIds: uploads.files.map((x) => x.id) }, to))
    void f.send(() => onSave(run, ({ told }) => {
      const said = t('work.assignedTo', { title: what, name: names })
      return told?.length ? said + t('work.alsoSeenBy', { names: told.map(nameOf).join(t('work.listSeparator')) }) : said
    }))
  }
  const move = (id: string) => {
    // 人、附件、自己加的优先级都是一家公司的，换了就要重选
    setEntity(id)
    setPicked(NOBODY)
    uploads.clear()
    f.setNeed('')
  }
  return (
    <Frame text={text} title={t(item ? 'work.toWhom' : 'work.assign')} note={item?.title} label={count ? t('work.assignTo', { name: names }) : t('work.assignIt')}
      need={f.need} busy={f.busy} onSend={send} onCancel={f.drop}
      onClose={() => f.leave({ title, content, priority, due, to, files: uploads.files, entityId: entityId || undefined })}>
      <div className="wk-form" onPaste={item ? undefined : uploads.onPaste} onChange={() => f.setNeed('')}>
        {!item && team && team.entities.length > 1 && (
          <fieldset className="wk-field" disabled={uploads.sending > 0}>
            <legend>{t('work.company')}</legend>
            <div className="wk-choices">
              {team.entities.map((e) => (
                <label key={e.id}>
                  <input type="radio" name="wk-company" checked={entityId === e.id} onChange={() => move(e.id)} />
                  <span>{e.name}</span>
                </label>
              ))}
            </div>
          </fieldset>
        )}
        {!item && (
          <>
            <label className="wk-field">
              <span>{t('work.whatToDo')}</span>
              <input className="input" autoFocus maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} />
            </label>
            <label className="wk-field">
              <span>{t('work.content')}</span>
              <textarea className="input" rows={3} maxLength={5000} placeholder={t('work.contentHint')} value={content} onChange={(e) => setContent(e.target.value)} />
            </label>
            <LevelField text={text} levels={levels} value={priority} onChange={setLevel} />
            <div className="wk-field"><DateField label={t('work.column.due')} value={due} min={today} onChange={setDue} /></div>
          </>
        )}
        <div className="wk-field" role="group" aria-label={t('work.toWhom')}>
          {!item && <span>{t('work.toWhom')}</span>}
          {team ? (
            <TargetPicker key={team.entityId} text={text} team={team} value={to} onChange={(next) => {
              setPicked(next)
              f.setNeed('')
            }} />
          ) : answer.error ? (
            <div className="wk-soft" role="alert">
              <p>{errorMessage(answer.error, t)}</p>
              <Button variant="quiet" size="small" onClick={() => void answer.refetch()}>{t('common.retry')}</Button>
            </div>
          ) : <p className="wk-soft" role="status">{t('common.loading')}</p>}
          {count > 1 && <small className="wk-soft">{t('work.oneEach')}</small>}
        </div>
        {!item && entityId && (
          <div className="wk-field">
            <span>{t('work.attachments')}</span>
            <Attach uploads={uploads} />
          </div>
        )}
      </div>
    </Frame>
  )
}
