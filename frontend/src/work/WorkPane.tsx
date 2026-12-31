import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useWorkLog, workApi, type LateCode, type WorkBoard, type WorkEvent, type WorkItem, type WorkStep } from '../api/work'
import { errorMessage } from '../lib/errors'
import { CloseIcon } from '../ui/icons'
import { asking, doing, isLate, statusOf, tint, TONES } from './rules'
import { shortName, type WorkText } from './useWorkText'
import { WorkFiles } from './WorkFiles'

function Fact({ label, note, tone, children }: { label: string; note?: string; tone?: string; children: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>
        {children}
        {note && <small className={tone}>{note}</small>}
      </dd>
    </div>
  )
}

function Tell({ title, bad, children }: { title: string; bad?: boolean; children: ReactNode }) {
  return <p className={`wk-tell${bad ? ' is-bad' : ''}`}><b>{title}</b>{children}</p>
}

/** 自己把大的工作拆成几步；改完离开那一格、勾一下就存 */
function Steps({ item, text, onFail }: { item: WorkItem; text: WorkText; onFail: (e: unknown) => void }) {
  const { t } = text
  const [steps, setSteps] = useState(item.steps)
  const [next, setNext] = useState('')
  const saving = useRef(Promise.resolve())
  const can = doing(item)
  if (!can && steps.length === 0) return null
  // 一次一次按顺序存：连着勾几下，后面的不会被前面的盖掉
  const save = (list: WorkStep[]) => {
    const before = steps
    setSteps(list)
    saving.current = saving.current.then(() => workApi.steps(item.id, list)).then(() => undefined, (e: unknown) => {
      setSteps(before)
      onFail(e)
    })
  }
  const change = (at: number, patch: Partial<WorkStep>) => steps.map((s, i) => (i === at ? { ...s, ...patch } : s))
  return (
    <section className="wk-steps">
      <h3>{t('work.steps')}{steps.length > 0 && <small>{steps.filter((s) => s.done).length}/{steps.length}</small>}</h3>
      <ul>
        {steps.map((s, i) => (
          <li key={s.id ?? `new-${i}`} className={s.done ? 'is-done' : undefined}>
            <input type="checkbox" checked={s.done} disabled={!can} aria-label={t('work.finishStep', { step: s.text })}
              onChange={(e) => save(change(i, { done: e.target.checked }))} />
            <input defaultValue={s.text} readOnly={!can} maxLength={200} aria-label={t('work.editStep')}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.currentTarget.blur()
              }}
              onBlur={(e) => {
                const words = e.target.value.trim()
                if (!words) e.target.value = s.text
                else if (words !== s.text) save(change(i, { text: words }))
              }} />
            {can && (
              <button type="button" className="wk-icon" aria-label={t('work.removeStep', { step: s.text })} onClick={() => save(steps.filter((_, at) => at !== i))}>
                <CloseIcon width={13} height={13} />
              </button>
            )}
          </li>
        ))}
        {can && (
          <li>
            <input value={next} maxLength={200} aria-label={t('work.addStep')} placeholder={t(steps.length ? 'work.anotherStep' : 'work.firstStep')}
              onChange={(e) => setNext(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== 'Enter' || e.nativeEvent.isComposing || !next.trim()) return
                save([...steps, { id: null, text: next.trim(), done: false }])
                setNext('')
              }} />
          </li>
        )}
      </ul>
    </section>
  )
}

function Log({ item, today, text }: { item: WorkItem; today: string; text: WorkText }) {
  const { t, day, stamp, nameOf } = text
  const log = useWorkLog(item)
  if (log.error) return <p className="wk-soft" role="alert">{errorMessage(log.error, t)}</p>
  if (!log.data) return <p className="wk-soft" role="status">{t('work.loading')}</p>
  const say = ({ kind, actor, detail }: WorkEvent): { title: string; more?: string; tone?: string } => {
    const read = (key: string) => (typeof detail[key] === 'string' ? (detail[key] as string) : '')
    const who = nameOf(actor)
    const whom = read('assignee') ? nameOf(read('assignee')) : t('work.theDepartment')
    const why = read('code') ? text.reason(read('code') as LateCode, read('note')) : ''
    switch (kind) {
      case 'assigned': return { title: t('work.log.assigned', { who, whom }) }
      case 'repeated': return { title: t('work.log.repeated', { whom }) }
      case 'edited': return read('to')
        ? { title: read('due') ? t('work.log.movedFrom', { who, from: day(read('due')), to: day(read('to')) }) : t('work.log.moved', { who, to: day(read('to')) }), more: why }
        : { title: t('work.log.edited', { who }) }
      case 'submitted': return { title: t('work.log.submitted', { who }), more: [read('result'), why && t('work.log.lateBecause', { reason: why })].filter(Boolean).join('\n') }
      case 'asked': return { title: t('work.log.asked', { who, to: day(read('to')) }), more: why }
      case 'accepted': return { title: t('work.log.accepted', { who }), tone: 'is-ok' }
      case 'returned': return { title: t('work.log.returned', { who }), more: read('reason'), tone: 'is-bad' }
      case 'extended': return { title: t('work.log.extended', { who, to: day(read('to')) }), tone: 'is-ok' }
      case 'refused': return { title: t('work.log.refused', { who }), more: read('reason'), tone: 'is-bad' }
      case 'handed': return { title: t('work.log.handed', { from: nameOf(read('from')), to: nameOf(read('to')) }) }
      case 'added':
      case 'listed':
      case 'withdrawn': return { title: t(`work.log.${kind}`, { who }) }
      default: return { title: t('work.log.edited', { who }) }
    }
  }
  return (
    <ol className="wk-log">
      {log.data.map((event, i) => {
        const { title, more, tone } = say(event)
        return <li key={i} className={tone}><b>{title}</b><time dateTime={event.at}>{stamp(event.at)}</time>{more && <p>{more}</p>}</li>
      })}
      {doing(item) && <li className="is-now"><b>{t('work.log.still')}</b><time>{text.leftOf(item, today)}</time></li>}
    </ol>
  )
}

/** 一项工作：电脑上从右边滑出来，手机上占满。和 AIOS 右边那个一样，有「内容」和「记录」 */
export function WorkPane({ item, board, text, actions, more, onFail, onClose }: {
  item: WorkItem
  board: WorkBoard
  text: WorkText
  /** 底下的主要按钮：交结果、通过、退回…… */
  actions: ReactNode
  /** 底下左边的小按钮：问 Head、编辑、删除 */
  more: ReactNode
  onFail: (e: unknown) => void
  onClose: () => void
}) {
  const { t, day, stamp, nameOf } = text
  const [tab, setTab] = useState<'content' | 'log'>('content')
  const title = useRef<HTMLHeadingElement>(null)
  const { today, me } = board.mine
  const mine = item.assignee === me
  const live = doing(item)
  const status = statusOf(item)

  // 打开后焦点进来，读屏先念名字；Esc 关掉（上面开着弹窗时 Esc 归弹窗）
  useEffect(() => title.current?.focus({ preventScroll: true }), [])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('dialog[open]')) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const result = item.finished && (
    <section>
      <h3>{t('work.result')}</h3>
      <p className="wk-text">{item.result}</p>
      <WorkFiles files={item.proof} />
    </section>
  )
  return (
    <aside className="wk-pane" aria-label={item.title}>
      <header>
        <h2 ref={title} tabIndex={-1}>{item.title}</h2>
        <button type="button" className="wk-icon" aria-label={t('common.close')} onClick={onClose}><CloseIcon width={18} height={18} /></button>
      </header>
      <div className="wk-tags">
        <span className="wk-tag is-tinted" style={tint(text.levelOf(item).color)}>{text.levelOf(item).name}</span>
        <span className={`wk-tag is-${TONES[status]}`}>{t(`work.status.${status}`)}</span>
      </div>
      <div className="wk-tabs" role="tablist">
        {(['content', 'log'] as const).map((key) => (
          <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)}>{t(`work.tab.${key}`)}</button>
        ))}
      </div>
      <div className="wk-pane-body" role="tabpanel">
        {tab === 'log' ? <Log item={item} today={today} text={text} /> : (
          <>
            <dl className="wk-facts">
              {!mine && item.assignee && <Fact label={t('work.column.doneBy')}>{nameOf(item.assignee)}</Fact>}
              {item.own ? <Fact label={t('work.addedAt')}>{stamp(item.at)}</Fact> : <Fact label={t('work.column.by')} note={stamp(item.at)}>{nameOf(item.by)}</Fact>}
              <Fact label={t('work.column.due')} note={live ? text.leftOf(item, today) : undefined}
                tone={isLate(item, today) ? 'is-bad' : live && item.due === today ? 'is-now' : undefined}>{day(item.due)}</Fact>
              {live && item.plan && item.plan > today && <Fact label={t('work.plannedDay')}>{day(item.plan)}</Fact>}
              {item.cycle && <Fact label={t('work.repeating')}>{text.cycle(item)}</Fact>}
              {item.finished && <Fact label={t('work.column.sent')}>{day(item.finished)}</Fact>}
              {item.firstDue && item.firstDue !== item.due && <Fact label={t('work.firstDue')}>{day(item.firstDue)}</Fact>}
            </dl>
            {!mine && result}
            {item.returnReason && live && <Tell bad title={t('work.returnReason')}>{item.returnReason}</Tell>}
            {item.ask && asking(item) && (
              <Tell title={t(mine ? 'work.askedUntil' : 'work.wantsUntil', { date: day(item.ask.to) })}>{text.reason(item.ask.code, item.ask.note)}</Tell>
            )}
            {item.ask?.refusal && <Tell bad title={t('work.status.refused')}>{item.ask.refusal}</Tell>}
            {mine && item.handed && (
              <Tell title={t('work.handedToYou', { name: shortName(nameOf(item.handed.from)) })}>
                {item.handed.due ? t('work.handedNotLate', { from: day(item.handed.due), to: day(item.due) }) : t('work.handedSameDue')}
              </Tell>
            )}
            {item.lateCode && <Tell title={t('work.whyLate')}>{text.reason(item.lateCode, item.lateNote)}</Tell>}
            <section>
              <h3>{t('work.content')}</h3>
              <p className={item.content ? 'wk-text' : 'wk-soft'}>{item.content || t('work.notWritten')}</p>
              <WorkFiles files={item.files} />
            </section>
            {mine && <Steps key={item.id} item={item} text={text} onFail={onFail} />}
            {mine && result}
          </>
        )}
      </div>
      <footer>{more}{actions && <><i />{actions}</>}</footer>
    </aside>
  )
}
