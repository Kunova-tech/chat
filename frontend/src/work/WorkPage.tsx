import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useNavigate, useSearchParams } from 'react-router'
import { useOpenChat } from '../api/chats'
import { usePeople } from '../api/users'
import { openedWork, seeWork, useWorkBoard, useWorkOpened, useWorkSummary, workApi, workKey, type WorkBoard, type WorkChanged, type WorkItem } from '../api/work'
import { PersonAvatar } from '../chat/PersonAvatar'
import { errorMessage } from '../lib/errors'
import { Button } from '../ui/Button'
import { CalendarIcon, ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon, CloseIcon, CommentIcon, PencilIcon, PlusIcon, SearchIcon, TrashIcon, UserPlusIcon } from '../ui/icons'
import { AssignForm } from './AssignForm'
import { asking, BUILT_IN, calendarEnd, calendarStart, doing, isLate, placeOf, slotsOf, statusOf, tint, TONES, type Tone } from './rules'
import { shortName, useWorkText } from './useWorkText'
import { WorkCalendar } from './WorkCalendar'
import { startWorkCard } from './workCard'
import type { Drafts } from './useForm'
import { ExtendForm, OwnForm, RefuseForm, SubmitForm } from './WorkForms'
import { WorkPane } from './WorkPane'
import '../styles/work.css'

type Pop = { kind: 'own' | 'assign' | 'submit' | 'extend' | 'refuse'; id?: string; due?: string }
interface Notice {
  text: string
  bad?: boolean
  undo?: string
}

/** 表格有多宽，决定画几栏（侧边不占地方，所以量表格自己，不看窗口） */
function useWidth() {
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(1200)
  useLayoutEffect(() => {
    const el = box.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const measure = () => setWidth(el.clientWidth || 1200)
    const eye = new ResizeObserver(measure)
    measure()
    eye.observe(el)
    return () => eye.disconnect()
  }, [])
  return { box, phone: width < 620, showDue: width >= 760, showBy: width >= 980 }
}

/**
 * 「工作」（/work，ADR-0044）：AIOS 派的工作在这里看、交、验收，和 AIOS「我的工作」同一张表。
 * ?item=<id> 打开一项（通知点开也是）。Head 能派工作（AssignForm）；固定工作、交接、管优先级只在 AIOS。
 */
export function WorkPage() {
  const { t } = useTranslation()
  const board = useWorkBoard()
  const client = useQueryClient()
  const { unread } = useWorkSummary()
  // 开着这一页、窗口也看得到：红色数字没了
  useEffect(() => {
    if (unread === 0) return
    const see = () => {
      if (document.visibilityState === 'visible') seeWork(client)
    }
    see()
    document.addEventListener('visibilitychange', see)
    return () => document.removeEventListener('visibilitychange', see)
  }, [unread, client])
  // 从聊天里的卡片点进来，那一项不在表里：带着它再要一次，拿到以前先显示表
  const openId = useSearchParams()[0].get('item')
  const listed = board.data && [...board.data.mine.items, ...board.data.queue, ...board.data.toShare, ...board.data.late].some((w) => w.id === openId)
  const wanted = useWorkOpened(board.data && openId && !listed ? openId : null)
  const shown = wanted.data?.opened?.id === openId ? wanted.data : board.data
  if (shown) return <Work board={shown} offline={board.isError} looking={wanted.isLoading} />
  return (
    <section className="wk-page">
      <h1 className="visually-hidden">{t('work.title')}</h1>
      {board.error ? (
        <div className="wk-none" role="alert">
          <p>{errorMessage(board.error, t)}</p>
          <Button variant="quiet" size="small" onClick={() => void board.refetch()}>{t('common.retry')}</Button>
        </div>
      ) : <p className="wk-none" role="status">{t('work.loading')}</p>}
    </section>
  )
}

function Work({ board, offline, looking }: { board: WorkBoard; offline: boolean; looking: boolean }) {
  const text = useWorkText(board)
  const { t, day, nameOf } = text
  const { today, me, entityId } = board.mine
  const client = useQueryClient()
  const navigate = useNavigate()
  const location = useLocation()
  const [params, setParams] = useSearchParams()
  const { box, phone, showDue, showBy } = useWidth()
  const [calendar, setCalendar] = useState(false)
  const [page, setPage] = useState(0)
  const [find, setFind] = useState('')
  const [shut, setShut] = useState<string[]>(['late-team'])
  const [quick, setQuick] = useState<Record<string, string>>({})
  const [pop, setPop] = useState<Pop | null>(null)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [busy, setBusy] = useState('')
  const drafts: Drafts = useRef(new Map())
  const openChat = useOpenChat()
  const faces = new Map(usePeople(Object.values(board.chat)).data?.map((p) => [p.id, p.avatarUrl]))

  const all = [...board.mine.items, ...board.queue, ...board.toShare, ...board.late, ...(board.opened ? [board.opened] : [])]
  const openId = params.get('item')
  const open = all.find((w) => w.id === openId)
  const popItem = all.find((w) => w.id === pop?.id)

  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(null), notice.undo ? 8000 : 4000)
    return () => window.clearTimeout(timer)
  }, [notice])

  // 点开的那一项有红点：看过就没了
  const freshOpen = open !== undefined && board.fresh.includes(open.id)
  const openedId = open?.id
  useEffect(() => {
    if (freshOpen && openedId) openedWork(client, openedId)
  }, [freshOpen, openedId, client])

  /** 打开一项往历史里加一步，手机上的返回键就是关掉它 */
  const show = (w: WorkItem) => setParams({ item: w.id }, { replace: open !== undefined, state: { from: 'table' } })
  const fromTable = (location.state as { from?: string } | null)?.from === 'table'
  const close = useCallback(() => {
    if (fromTable) navigate(-1)
    else setParams({}, { replace: true })
  }, [fromTable, navigate, setParams])

  const fail = (e: unknown) => {
    setNotice({ text: errorMessage(e, t), bad: true })
    void client.invalidateQueries({ queryKey: workKey })
  }
  /** 做一件事：成了重新拿整页再说一句，没成说原因。返回成没成，弹窗靠它决定关不关 */
  const act = async (key: string, run: () => Promise<unknown>, done: string | ((result: unknown) => Notice)) => {
    setBusy(key)
    try {
      const result = await run()
      await client.invalidateQueries({ queryKey: workKey })
      setNotice(typeof done === 'string' ? { text: done, undo: (result as WorkChanged | undefined)?.undo ?? undefined } : done(result))
      return true
    } catch (e) {
      fail(e)
      return false
    } finally {
      setBusy('')
    }
  }
  const undo = (ticket: string) => void act('undo', () => workApi.undo(ticket), t('work.undone'))

  const mine = (w: WorkItem) => w.assignee === me
  const canShare = (w: WorkItem) => board.toShare.some((x) => x.id === w.id)
  const toJudge = (w: WorkItem) => board.queue.some((q) => q.id === w.id)
  const sender = (w: WorkItem) => shortName(nameOf(w.by))
  const worker = (w: WorkItem) => shortName(nameOf(w.assignee))

  /** 带着整张工作卡片去私聊：员工问派工作的 Head，Head 找做的人。对方不在 chat 就没有这个按钮 */
  const partner = (w: WorkItem) => {
    const id = mine(w) ? w.by : w.assignee
    return id && id !== me && board.chat[id] ? { chatId: board.chat[id], name: shortName(nameOf(id)), label: t(mine(w) ? 'work.askHead' : 'work.findWorker', { name: shortName(nameOf(id)) }) } : null
  }
  const talk = async (w: WorkItem, chatId: string) => {
    const level = text.levelOf(w)
    try {
      const conversation = await openChat.mutateAsync([chatId])
      startWorkCard(conversation.id, {
        itemId: w.id, title: w.title, color: level.color, status: statusOf(w), due: w.due,
        // 固定的三种传代号（各人按自己的语言看），自己加的传名字
        priority: BUILT_IN.some((l) => l.id === level.id) ? level.id : level.name,
        ...(w.content ? { content: w.content } : {}),
        ...(w.returnReason && doing(w) ? { returnReason: w.returnReason } : {}),
        ...(w.files.length ? { files: w.files.map((f) => f.name) } : {}),
      })
      navigate(`/chat/c/${conversation.id}`)
    } catch (e) {
      fail(e)
    }
  }

  const plan = (w: WorkItem, on: string) => {
    if (!doing(w) || on === placeOf(w, today)) return
    // 排到期限之后：自己加的改期限，Head 派的要申请延期。已经超时的本来就是今天要做的
    if (on > w.due) {
      if (asking(w)) return setNotice({ text: t('work.alreadyAsked') })
      return setPop({ kind: w.own ? 'own' : 'extend', id: w.id, due: on })
    }
    void act(w.id, () => workApi.plan(w.id, on), t('work.planned', { title: w.title, date: day(on) }))
  }
  const decide = (w: WorkItem) =>
    void act(w.id, () => workApi.decide(w.id, true),
      w.state === 'waiting' ? t('work.accepted', { title: w.title }) : t('work.extendedTo', { title: w.title, date: day(w.ask?.to ?? w.due) }))
  const remove = (w: WorkItem) => {
    if (open?.id === w.id) close()
    void act(w.id, () => workApi.remove(w.id), t('work.removed', { title: w.title }))
  }

  /** 这项工作现在能按的主要按钮 */
  const actions = (w: WorkItem, small: boolean) => {
    const size = small ? 'small' : 'normal'
    const button = (label: string, onClick: () => void, quiet?: boolean) => (
      <Button key={label} size={size} variant="quiet" className={quiet ? 'wk-act' : 'wk-act is-main'} busy={!quiet && busy === w.id} onClick={onClick}>{label}</Button>
    )
    if (toJudge(w)) {
      return w.state === 'waiting'
        ? <>{button(t('work.return'), () => setPop({ kind: 'refuse', id: w.id }), true)}{button(t('work.accept'), () => decide(w))}</>
        : <>{button(t('work.refuse'), () => setPop({ kind: 'refuse', id: w.id }), true)}{button(t('work.allow'), () => decide(w))}</>
    }
    if (canShare(w)) return button(t('work.assignShort'), () => setPop({ kind: 'assign', id: w.id }))
    if (!mine(w)) return null
    if (w.state === 'waiting') return button(t('work.withdraw'), () => void act(w.id, () => workApi.withdraw(w.id), t('work.withdrawn', { title: w.title })), true)
    if (!doing(w)) return null
    return (
      <>
        {!small && !w.own && !asking(w) && button(t('work.extend'), () => setPop({ kind: 'extend', id: w.id }), true)}
        {button(t(w.returnReason ? 'work.submitAgain' : 'work.submit'), () => setPop({ kind: 'submit', id: w.id }))}
      </>
    )
  }
  const editable = (w: WorkItem) => w.own && mine(w) && doing(w)
  const paneExtras = (w: WorkItem) => {
    const other = partner(w)
    return (
      <>
        {other && (
          <button type="button" className="wk-quiet" disabled={openChat.isPending} onClick={() => void talk(w, other.chatId)}>
            <CommentIcon width={16} height={16} aria-hidden="true" />{other.label}
          </button>
        )}
        {editable(w) && (
          <>
            <button type="button" className="wk-icon" aria-label={t('work.edit')} title={t('work.edit')} onClick={() => setPop({ kind: 'own', id: w.id })}><PencilIcon width={17} height={17} /></button>
            <button type="button" className="wk-icon is-delete" aria-label={t('work.delete')} title={t('work.delete')} onClick={() => remove(w)}><TrashIcon width={17} height={17} /></button>
          </>
        )}
      </>
    )
  }

  const words = find.trim().toLowerCase()
  const hit = (w: WorkItem) => !words || text.has(w, words)
  const items = board.mine.items.filter(hit)
  const slots = slotsOf(items, today, text.order, words !== '')
  const queue = board.queue.filter(hit)
  const toShare = board.toShare.filter(hit)
  const team = board.late.filter((w) => hit(w) && !queue.includes(w) && !mine(w)).sort(text.order)
  const leaving = words ? [] : board.leaving
  const nothing = queue.length + toShare.length + leaving.length + team.length + slots.length === 0
  const from = calendarStart(today, page)

  const tone = (w: WorkItem) => (isLate(w, today) ? 'is-bad' : doing(w) && w.due === today ? 'is-now' : doing(w) ? '' : 'is-ok')
  const face = (id: string | null, name = nameOf(id)) => (
    <td className="is-person">
      <span>
        <PersonAvatar userId={(id && board.chat[id]) || null} name={nameOf(id)} size={24} src={faces.get((id && board.chat[id]) || '')} />
        <b>{name}</b>
      </span>
    </td>
  )
  const priority = (w: WorkItem) => <td className="is-fill is-tinted" style={tint(text.levelOf(w).color)}>{text.levelOf(w).name}</td>
  const fill = (name: string, color: Tone) => <td className={`is-fill is-${color}`}>{name}</td>
  const status = (w: WorkItem) => fill(t(`work.status.${statusOf(w)}`), TONES[statusOf(w)])
  const rowProps = (w: WorkItem) => ({
    className: openId === w.id ? 'is-open' : undefined,
    onClick: (e: MouseEvent) => {
      if (!(e.target as Element).closest('.wk-act, .wk-mini')) show(w)
    },
  })
  const title = (w: WorkItem, line: string, cls = '') => {
    const other = phone ? null : partner(w)
    return (
      <td className="is-title">
        <div>
          {board.fresh.includes(w.id) && <i className="wk-dot" role="img" aria-label={t('work.fresh')} title={t('work.fresh')} />}
          <button type="button" className="wk-name">{w.title}</button>
          {!phone && w.cycle && <small>{text.cycle(w)}</small>}
          {phone && <em className={cls}>{line}</em>}
          {other && (
            <button type="button" className="wk-mini" aria-label={other.label} title={other.label} onClick={() => void talk(w, other.chatId)}>
              <CommentIcon width={17} height={17} />
            </button>
          )}
        </div>
      </td>
    )
  }
  const group = (key: string, name: string, count: number, color: string, span: number, body: ReactNode) => (
    <tbody key={key} style={{ '--group': color } as CSSProperties}>
      <tr className="wk-group">
        <td colSpan={span}>
          <button type="button" aria-expanded={!shut.includes(key)} onClick={() => setShut((list) => (list.includes(key) ? list.filter((x) => x !== key) : [...list, key]))}>
            <ChevronDownIcon width={16} height={16} />
            <b>{name}</b>
            <small>{t('work.count', { count })}</small>
          </button>
        </td>
      </tr>
      {!shut.includes(key) && body}
    </tbody>
  )

  // Head 的两组：同样的栏目
  const headSpan = 3 + (phone ? 0 : 2) + (showBy ? 1 : 0)
  const headCols = (
    <colgroup>
      <col /><col className="is-priority" />{!phone && <col className="is-by" />}<col className="is-status" />
      {showBy && <col className="is-note" />}{!phone && <col className="is-judge" />}
    </colgroup>
  )
  const headNames = (what: string, said: string) => (
    <tr className="wk-heads">
      <th className="is-title">{t('work.column.title')}</th>
      <th>{t('work.column.priority')}</th>
      {!phone && <th>{t('work.column.doneBy')}</th>}
      <th>{what}</th>
      {showBy && <th>{said}</th>}
      {!phone && <th><span className="visually-hidden">{t('work.column.actions')}</span></th>}
    </tr>
  )
  const headRow = (w: WorkItem, state: ReactNode, said: string, line: string, cls = '', end: ReactNode = actions(w, true)) => (
    <tr key={w.id} {...rowProps(w)}>
      {title(w, line, cls)}
      {priority(w)}
      {!phone && (w.assignee ? face(w.assignee) : <td>{board.departments[w.department ?? ''] ?? t('work.theDepartment')}</td>)}
      {state}
      {showBy && <td className={`is-note ${cls}`} title={said}>{said}</td>}
      {!phone && <td className="is-actions">{end}</td>}
    </tr>
  )
  const queueCount = queue.length + toShare.length + leaving.length

  const quickAdd = async (key: string, due: string) => {
    const wanted = (quick[key] ?? '').trim()
    if (!wanted || !entityId) return
    if (await act(`add-${key}`, () => workApi.add(entityId, { title: wanted, priority: 'normal', due }), t('work.added', { title: wanted }))) {
      setQuick((old) => ({ ...old, [key]: '' }))
    }
  }
  const span = 3 + (showBy ? 1 : 0) + (showDue ? 1 : 0) + (phone ? 0 : 2)

  const form = { text, today, drafts, onClose: () => setPop(null) }
  const formKey = `${pop?.kind}:${pop?.id ?? ''}:${pop?.due ?? ''}`
  return (
    <section className={`wk-page${phone ? ' is-phone' : ''}`}>
      <h1 className="visually-hidden">{t('work.title')}</h1>
      <div className="wk-bar">
        {entityId && (
          <Button size="small" onClick={() => setPop({ kind: 'own' })}>
            <PlusIcon width={16} height={16} aria-hidden="true" />{t('work.add')}
          </Button>
        )}
        {board.head && (
          <Button size="small" variant="quiet" onClick={() => setPop({ kind: 'assign' })}>
            <UserPlusIcon width={16} height={16} aria-hidden="true" />{t('work.assign')}
          </Button>
        )}
        <label className="wk-find">
          <SearchIcon width={16} height={16} aria-hidden="true" />
          <input type="text" value={find} placeholder={t('work.find')} aria-label={t('work.find')} onChange={(e) => setFind(e.target.value)} />
          {find && <button type="button" className="wk-icon" aria-label={t('work.clearFind')} onClick={() => setFind('')}><CloseIcon width={13} height={13} /></button>}
        </label>
        {calendar && (
          <div className="wk-range">
            <button type="button" className="wk-icon" aria-label={t('work.earlierWeeks')} title={t('work.earlierWeeks')} onClick={() => setPage(page - 1)}><ChevronLeftIcon width={18} height={18} /></button>
            <button type="button" className="wk-icon" aria-label={t('work.laterWeeks')} title={t('work.laterWeeks')} onClick={() => setPage(page + 1)}><ChevronRightIcon width={18} height={18} /></button>
            <h2>{day(from)} – {day(calendarEnd(from))}</h2>
          </div>
        )}
        <i />
        <button type="button" className={`wk-tool${calendar ? ' is-on' : ''}`} aria-pressed={calendar} title={t(calendar ? 'work.backToTable' : 'work.calendar')}
          onClick={() => {
            setPage(0)
            setCalendar(!calendar)
          }}>
          <CalendarIcon width={18} height={18} aria-hidden="true" /><span>{t('work.calendar')}</span>
        </button>
      </div>
      {offline && <p className="wk-offline" role="status">{t('work.offline')}</p>}

      <div className="wk-scroll" ref={box}>
        {calendar ? (
          <WorkCalendar key={page} text={text} start={from} page={page} today={today} items={items} onOpen={show} onPlan={plan}
            onAdd={(on) => entityId && setPop({ kind: 'own', due: on })} />
        ) : nothing ? (
          <p className="wk-none">{words ? t('work.notFound', { find: find.trim() }) : t('work.empty')}</p>
        ) : (
          <>
            {queueCount > 0 && (
              <table className="wk-table">
                {headCols}
                {group('queue', t('work.needsYou'), queueCount, '#8570d6', headSpan, (
                  <>
                    {headNames(t('work.column.what'), t('work.column.said'))}
                    {leaving.map((p) => {
                      const going = p.kind === 'left' || !p.on ? t(`work.going.${p.kind}`) : t(`work.goingOn.${p.kind}`, { date: day(p.on) })
                      return (
                        <tr key={`going-${p.person}`} className="is-still">
                          <td className="is-title"><div><b className="wk-name">{t('work.workOf', { name: shortName(nameOf(p.person)), count: p.open })}</b>{phone && <em>{t('work.handOverInAios')}</em>}</div></td>
                          <td className="is-muted">–</td>
                          {!phone && face(p.person)}
                          {fill(t(`work.going.${p.kind}`), 'bad')}
                          {showBy && <td className="is-note">{going}</td>}
                          {!phone && <td className="is-muted">{t('work.handOverInAios')}</td>}
                        </tr>
                      )
                    })}
                    {toShare.map((w) => headRow(w, fill(t('work.status.department'), 'wait'), t('work.dueOn', { date: day(w.due) }), t('work.dueOn', { date: day(w.due) })))}
                    {queue.map((w) => (w.state === 'waiting'
                      ? headRow(w, fill(t('work.resultIn'), 'wait'), w.result ?? '', worker(w))
                      : headRow(w, fill(t('work.wantsLonger'), 'bad'),
                          w.ask ? t('work.untilBecause', { date: day(w.ask.to), reason: text.reason(w.ask.code, w.ask.note) }) : '', worker(w))))}
                  </>
                ))}
              </table>
            )}
            {team.length > 0 && (
              <table className="wk-table">
                {headCols}
                {group('late-team', t('work.teamLate'), team.length, '#e0526a', headSpan, (
                  <>
                    {headNames(t('work.column.status'), t('work.column.left'))}
                    {team.map((w) => headRow(w, status(w), text.leftOf(w, today), `${worker(w)} · ${text.leftOf(w, today)}`, 'is-bad'))}
                  </>
                ))}
              </table>
            )}
            <table className="wk-table">
              <colgroup>
                <col /><col className="is-priority" /><col className="is-status" />{showBy && <col className="is-by" />}{showDue && <col className="is-due" />}
                {!phone && <><col className="is-left" /><col className="is-do" /></>}
              </colgroup>
              {slots.map((slot) => group(slot.key, t(`work.slot.${slot.key}`), slot.items.length, slot.color, span, (
                <>
                  {slot.items.length > 0 && (
                    <tr className="wk-heads">
                      <th className="is-title">{t('work.column.title')}</th>
                      <th>{t('work.column.priority')}</th>
                      <th>{t('work.column.status')}</th>
                      {showBy && <th>{t('work.column.by')}</th>}
                      {showDue && <th>{t('work.column.due')}</th>}
                      {!phone && (
                        <>
                          <th>{t(slot.key === 'sent' ? 'work.column.sent' : 'work.column.left')}</th>
                          <th><span className="visually-hidden">{t('work.column.actions')}</span></th>
                        </>
                      )}
                    </tr>
                  )}
                  {slot.items.map((w) => (
                    <tr key={w.id} {...rowProps(w)}>
                      {title(w, text.leftOf(w, today), tone(w))}
                      {priority(w)}
                      {status(w)}
                      {showBy && face(w.own ? me : w.by, w.own ? t('work.myself') : undefined)}
                      {showDue && <td>{day(w.due)}</td>}
                      {!phone && (
                        <>
                          <td className={`is-left ${tone(w)}`}>{text.leftOf(w, today)}</td>
                          <td className="is-actions">{actions(w, true)}</td>
                        </>
                      )}
                    </tr>
                  ))}
                  {slot.add && !words && entityId && (
                    <tr className="wk-new">
                      <td colSpan={span}>
                        <input value={quick[slot.key] ?? ''} maxLength={200} placeholder={t('work.quickAdd')} disabled={busy === `add-${slot.key}`}
                          aria-label={t('work.addTo', { group: t(`work.slot.${slot.key}`) })} onChange={(e) => setQuick({ ...quick, [slot.key]: e.target.value })}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && !e.nativeEvent.isComposing) void quickAdd(slot.key, slot.add)
                          }} />
                      </td>
                    </tr>
                  )}
                </>
              )))}
            </table>
          </>
        )}
      </div>

      {open && <WorkPane key={open.id} item={open} board={board} text={text} actions={actions(open, false)} more={paneExtras(open)} onFail={fail} onClose={close} />}
      {openId && !open && (
        <aside className="wk-pane" aria-label={t('work.title')}>
          <header><h2>{t(looking ? 'work.loading' : 'work.cannotSee')}</h2><button type="button" className="wk-icon" aria-label={t('common.close')} onClick={close}><CloseIcon width={18} height={18} /></button></header>
        </aside>
      )}

      {pop?.kind === 'own' && entityId && (
        <OwnForm key={formKey} {...form} item={popItem} due={pop.due} entityId={popItem?.entityId ?? entityId} levels={text.choices}
          onSave={(work) => popItem
            ? act(popItem.id, () => workApi.edit(popItem.id, work), t('work.saved'))
            : act('add', () => workApi.add(entityId, work), t('work.added', { title: work.title }))} />
      )}
      {pop?.kind === 'assign' && (popItem || !pop.id) && (
        <AssignForm key={formKey} {...form} item={popItem}
          onSave={(run, done) => act('assign', run, (result) => ({ text: done(result as WorkChanged), undo: (result as WorkChanged).undo ?? undefined })).then((ok) => {
            // 分出去的那一项不在这一页了，开着的详情跟着关
            if (ok && popItem && open?.id === popItem.id) close()
            return ok
          })} />
      )}
      {pop?.kind === 'submit' && popItem && (
        <SubmitForm key={formKey} {...form} item={popItem}
          onSave={(body) => act(popItem.id, () => workApi.submit(popItem.id, body), t('work.submitted', { title: popItem.title }))} />
      )}
      {pop?.kind === 'extend' && popItem && (
        <ExtendForm key={formKey} {...form} item={popItem} due={pop.due}
          onSave={(body) => act(popItem.id, () => workApi.extend(popItem.id, body), t('work.asked', { name: sender(popItem), date: day(body.to) }))} />
      )}
      {pop?.kind === 'refuse' && popItem && (
        <RefuseForm key={formKey} {...form} item={popItem}
          onSave={(reason) => act(popItem.id, () => workApi.decide(popItem.id, false, reason),
            t(popItem.state === 'waiting' ? 'work.returnedTo' : 'work.refusedTo', { title: popItem.title, name: worker(popItem) }))} />
      )}
      {notice && (
        <div className={`cal-toast wk-toast${notice.bad ? ' is-bad' : ''}`} role={notice.bad ? 'alert' : 'status'}>
          <span>{notice.text}</span>
          {notice.undo && <button type="button" onClick={() => undo(notice.undo!)}>{t('work.undo')}</button>}
        </div>
      )}
    </section>
  )
}

