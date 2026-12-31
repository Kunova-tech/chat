import { describe, expect, it } from 'vitest'
import type { WorkItem } from '../api/work'
import { calendarEnd, calendarStart, placeOf, slotsOf, statusOf } from './rules'

const today = '2026-12-31' // 星期四
const item = (over: Partial<WorkItem>): WorkItem => ({
  id: over.id ?? 'w', entityId: 'e', job: null, state: 'doing', own: false, title: 'x', content: null, priority: 'normal', due: today, firstDue: null, plan: null,
  steps: [], result: null, finished: null, returnReason: null, returns: 0, wasLate: false, lateCode: null, lateNote: null, lateKnown: false, ask: null, cycle: null,
  handed: null, keep: false, assignee: 'me', department: null, by: 'head', at: '2026-12-30T01:00:00Z', files: [], proof: [], ...over,
}) as WorkItem

describe('工作分组', () => {
  const slots = (items: WorkItem[]) => Object.fromEntries(slotsOf(items, today, () => 0, false).map((s) => [s.key, s.items.map((w) => w.id)]))

  it('过了期的进「超时」，排在今天做的进「今天」，交了的不管几时要都进「交了的」', () => {
    expect(slots([
      item({ id: 'late', due: '2026-12-30' }),
      item({ id: 'today' }),
      item({ id: 'planned', due: '2027-01-08', plan: today }),
      item({ id: 'sat', due: '2027-01-02' }),
      item({ id: 'next', due: '2027-01-04' }),
      item({ id: 'far', due: '2027-02-01' }),
      item({ id: 'sent', due: '2026-12-30', state: 'waiting', finished: today }),
    ])).toEqual({ late: ['late'], today: ['today', 'planned'], week: ['sat'], next: ['next'], later: ['far'], sent: ['sent'] })
  })

  it('没有工作时，今天、这星期、下星期还在，好直接加', () => {
    expect(Object.keys(slots([]))).toEqual(['today', 'week', 'next'])
  })
})

describe('日历', () => {
  it('从这星期的星期天开始，看五个星期，一次翻四个星期', () => {
    expect(calendarStart(today, 0)).toBe('2026-12-27')
    expect(calendarEnd('2026-12-27')).toBe('2027-01-30')
    expect(calendarStart(today, 1)).toBe('2027-01-24')
  })
  it('超时没做完的放在今天', () => expect(placeOf(item({ due: '2026-12-20' }), today)).toBe(today))
})

describe('状态', () => {
  it.each([
    [{}, 'doing'], [{ returnReason: '少了 J3' }, 'returned'], [{ state: 'waiting' }, 'waiting'],
    [{ ask: { to: '2027-01-05', code: 'busy', note: null, refusal: null } }, 'asking'],
    [{ state: 'done', finished: today, wasLate: false }, 'doneOnTime'],
  ])('%j → %s', (over, code) => expect(statusOf(item(over as Partial<WorkItem>))).toBe(code))
})
