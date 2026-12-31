import { useState, type ReactNode, type RefObject } from 'react'
import type { LateCode, LateReason, WorkContent, WorkFile, WorkItem } from '../api/work'
import { DateField } from '../calendar/DateField'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { addDays, isLate, owesReason, tint, type Level } from './rules'
import { shortName, type WorkText } from './useWorkText'
import { useUploads } from './useUploads'
import { Attach } from './WorkFiles'

const REASONS: LateCode[] = ['waiting', 'busy', 'harder', 'interrupted', 'other']

interface Draft {
  title?: string
  content?: string
  priority?: string
  files?: WorkFile[]
  result?: string
  code?: LateCode
  note?: string
}
/** 不小心关掉弹窗，写过的还在；点「取消」才不要 */
export type Drafts = RefObject<Map<string, Draft>>

interface FormProps {
  text: WorkText
  today: string
  drafts: Drafts
  onClose: () => void
}

/** 做成了就关掉、草稿也不要了；没成功弹窗留着，错误写在页面底下的提示里 */
type Save = Promise<boolean>

function useForm(drafts: Drafts, key: string, onClose: () => void) {
  const [draft] = useState<Draft>(() => drafts.current.get(key) ?? {})
  const [busy, setBusy] = useState(false)
  const [need, setNeed] = useState('')
  return {
    draft, busy, need, setNeed,
    leave: (now: Draft) => {
      drafts.current.set(key, now)
      onClose()
    },
    drop: () => {
      drafts.current.delete(key)
      onClose()
    },
    send: async (save: () => Save) => {
      setBusy(true)
      const done = await save()
      setBusy(false)
      if (!done) return
      drafts.current.delete(key)
      onClose()
    },
  }
}

function useReason(draft: Draft) {
  const [code, setCode] = useState(draft.code)
  const [note, setNote] = useState(draft.note ?? '')
  const value: LateReason = { lateCode: code, lateNote: note.trim() || undefined }
  return { code, setCode, note, setNote, value, problem: !code ? 'reason' : code === 'other' && !note.trim() ? 'reasonNote' : '' }
}

function ReasonField({ text, label, reason }: { text: WorkText; label: string; reason: ReturnType<typeof useReason> }) {
  const { t } = text
  return (
    <fieldset className="wk-field">
      <legend>{label}</legend>
      <div className="wk-choices">
        {REASONS.map((code) => (
          <label key={code}>
            <input type="radio" name="wk-reason" checked={reason.code === code} onChange={() => reason.setCode(code)} />
            <span>{t(`work.reason.${code}`)}</span>
          </label>
        ))}
      </div>
      {reason.code && (
        <input className="input" maxLength={500} value={reason.note} aria-label={t('work.moreAboutIt')}
          placeholder={t(reason.code === 'other' ? 'work.whichReason' : 'work.moreAboutItOptional')} onChange={(e) => reason.setNote(e.target.value)} />
      )}
    </fieldset>
  )
}

function Frame({ text, title, note, label, need, busy, onSend, onCancel, onClose, children }: {
  text: WorkText
  title: string
  note?: string
  label: string
  need: string
  busy: boolean
  onSend: () => void
  onCancel: () => void
  onClose: () => void
  children: ReactNode
}) {
  return (
    <Dialog open title={title} onClose={onClose} className="wk-dialog"
      actions={
        <>
          {need && <p className="wk-need" role="alert">{need}</p>}
          <Button variant="quiet" onClick={onCancel}>{text.t('common.cancel')}</Button>
          <Button busy={busy} onClick={onSend}>{label}</Button>
        </>
      }>
      {note && <p className="wk-soft wk-about">{note}</p>}
      {children}
    </Dialog>
  )
}

/** 加工作，或者改自己加的 */
export function OwnForm({ item, due: wish, entityId, levels, onSave, ...form }: FormProps & {
  item?: WorkItem
  due?: string
  entityId: string
  levels: Level[]
  onSave: (work: WorkContent & LateReason) => Save
}) {
  const { text, today } = form
  const { t, day } = text
  const f = useForm(form.drafts, `own:${item?.id ?? ''}`, form.onClose)
  const [title, setTitle] = useState(f.draft.title ?? item?.title ?? '')
  const [content, setContent] = useState(f.draft.content ?? item?.content ?? '')
  const [priority, setPriority] = useState(f.draft.priority ?? item?.priority ?? 'normal')
  const [due, setDue] = useState(wish ?? item?.due ?? today)
  const uploads = useUploads(entityId, f.draft.files ?? item?.files ?? [])
  const reason = useReason(f.draft)
  const moved = item !== undefined && due !== item.due
  const askWhy = item !== undefined && moved && owesReason(item, today)
  const send = () => {
    if (!title.trim()) return f.setNeed(t('work.need.title'))
    if (due < today && (!item || moved)) return f.setNeed(t('errors.work_due_past'))
    if (askWhy && reason.problem) return f.setNeed(t(`work.need.${reason.problem}`))
    if (uploads.sending) return f.setNeed(t('work.need.upload'))
    void f.send(() => onSave({
      title: title.trim(), content: content.trim(), priority, due, fileIds: uploads.files.map((x) => x.id), ...(askWhy ? reason.value : {}),
    }))
  }
  return (
    <Frame text={text} title={t(item ? 'work.editWork' : 'work.add')} label={t(item ? 'work.save' : 'work.addIt')} need={f.need} busy={f.busy}
      onSend={send} onCancel={f.drop} onClose={() => f.leave({ title, content, priority, files: uploads.files, code: reason.code, note: reason.note })}>
      <div className="wk-form" onPaste={uploads.onPaste} onChange={() => f.setNeed('')}>
        <label className="wk-field">
          <span>{t('work.whatToDo')}</span>
          <input className="input" autoFocus maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) send()
            }} />
        </label>
        <label className="wk-field">
          <span>{t('work.content')}</span>
          <textarea className="input" rows={3} maxLength={5000} placeholder={t('work.contentHint')} value={content} onChange={(e) => setContent(e.target.value)} />
        </label>
        <div className="wk-field">
          <span>{t('work.attachments')}</span>
          <Attach uploads={uploads} />
        </div>
        <fieldset className="wk-field">
          <legend>{t('work.column.priority')}</legend>
          <div className="wk-choices">
            {levels.map((l) => (
              <label key={l.id} style={tint(l.color)} className="is-tinted">
                <input type="radio" name="wk-priority" checked={priority === l.id} onChange={() => setPriority(l.id)} />
                <span>{l.name}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <div className="wk-field">
          <DateField label={t('work.column.due')} value={due} min={item && !moved ? undefined : today} onChange={setDue} />
          {item && moved && isLate(item, today) && <small className="wk-soft">{t('work.staysLate', { date: day(item.due) })}</small>}
        </div>
        {askWhy && <ReasonField text={text} label={t('work.whyLate')} reason={reason} />}
      </div>
    </Frame>
  )
}

export function SubmitForm({ item, onSave, ...form }: FormProps & {
  item: WorkItem
  onSave: (body: { result: string; fileIds: string[] } & LateReason) => Save
}) {
  const { text, today } = form
  const { t } = text
  const f = useForm(form.drafts, `submit:${item.id}`, form.onClose)
  const [result, setResult] = useState(f.draft.result ?? item.result ?? '')
  const uploads = useUploads(item.entityId, f.draft.files ?? item.proof)
  const reason = useReason(f.draft)
  const askWhy = owesReason(item, today)
  const stepsLeft = item.steps.filter((s) => !s.done).length
  const name = t(item.returnReason ? 'work.submitAgain' : 'work.submit')
  const send = () => {
    if (!result.trim()) return f.setNeed(t('work.need.result'))
    if (askWhy && reason.problem) return f.setNeed(t(`work.need.${reason.problem}`))
    if (uploads.sending) return f.setNeed(t('work.need.upload'))
    void f.send(() => onSave({ result: result.trim(), fileIds: uploads.files.map((x) => x.id), ...(askWhy ? reason.value : {}) }))
  }
  return (
    <Frame text={text} title={name} note={item.title} label={name} need={f.need} busy={f.busy} onSend={send} onCancel={f.drop}
      onClose={() => f.leave({ result, files: uploads.files, code: reason.code, note: reason.note })}>
      <div className="wk-form" onPaste={uploads.onPaste} onChange={() => f.setNeed('')}>
        {/* Enter 是换行，点按钮才交，不会误交 */}
        <label className="wk-field">
          <span>{t('work.whatWasDone')}</span>
          <textarea className="input" autoFocus rows={4} maxLength={5000} placeholder={t('work.resultHint')} value={result} onChange={(e) => setResult(e.target.value)} />
        </label>
        <div className="wk-field">
          <span>{t('work.mediaOptional')}</span>
          <Attach media uploads={uploads} />
        </div>
        {stepsLeft > 0 && <p className="wk-soft">{t('work.stepsLeft', { count: stepsLeft })}</p>}
        {askWhy && <ReasonField text={text} label={t('work.whyLate')} reason={reason} />}
      </div>
    </Frame>
  )
}

export function ExtendForm({ item, due: wish, onSave, ...form }: FormProps & {
  item: WorkItem
  due?: string
  onSave: (body: { to: string; code: LateCode; note?: string }) => Save
}) {
  const { text, today } = form
  const { t, day } = text
  const f = useForm(form.drafts, `extend:${item.id}`, form.onClose)
  const late = isLate(item, today)
  const [to, setTo] = useState(wish ?? addDays(late ? today : item.due, 1))
  const reason = useReason(f.draft)
  const send = () => {
    if (to <= item.due || to < today) return f.setNeed(t('errors.work_later_date_required'))
    const { code } = reason
    if (!code || reason.problem) return f.setNeed(t(`work.need.${reason.problem}`))
    void f.send(() => onSave({ to, code, note: reason.note.trim() || undefined }))
  }
  return (
    <Frame text={text} title={t('work.askExtension')} note={item.title} label={t('work.sendRequest')} need={f.need} busy={f.busy} onSend={send}
      onCancel={f.drop} onClose={() => f.leave({ code: reason.code, note: reason.note })}>
      <div className="wk-form" onChange={() => f.setNeed('')}>
        <div className="wk-field">
          <DateField label={t('work.extendTo')} value={to} min={addDays(late ? today : item.due, late ? 0 : 1)} onChange={setTo} />
          <small className="wk-soft">{t(late ? 'work.staysLate' : 'work.wasDue', { date: day(item.due) })}</small>
        </div>
        <ReasonField text={text} label={t(late ? 'work.whyLate' : 'work.whyExtend')} reason={reason} />
      </div>
    </Frame>
  )
}

/** Head：退回，或者不同意延期。要写原因 */
export function RefuseForm({ item, onSave, ...form }: FormProps & { item: WorkItem; onSave: (reason: string) => Save }) {
  const { text } = form
  const { t } = text
  const f = useForm(form.drafts, `refuse:${item.id}:${item.state}`, form.onClose)
  const [why, setWhy] = useState(f.draft.note ?? '')
  const back = item.state === 'waiting'
  const label = t(back ? 'work.whatToRedo' : 'work.whyNot')
  const send = () => (why.trim() ? void f.send(() => onSave(why.trim())) : f.setNeed(t('work.need.why')))
  return (
    <Frame text={text} title={t(back ? 'work.return' : 'work.refuseTitle')} note={item.title} need={f.need} busy={f.busy} onSend={send} onCancel={f.drop}
      label={t(back ? 'work.returnTo' : 'work.tell', { name: shortName(text.nameOf(item.assignee)) })} onClose={() => f.leave({ note: why })}>
      <label className="wk-field">
        <span>{label}</span>
        <textarea className="input" autoFocus rows={4} maxLength={500} value={why}
          onChange={(e) => {
            f.setNeed('')
            setWhy(e.target.value)
          }} />
      </label>
    </Frame>
  )
}
