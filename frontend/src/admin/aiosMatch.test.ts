import { describe, expect, it } from 'vitest'
import type { DepartmentRow } from '../api/admin'
import type { AiosEntity } from '../api/aios'
import { firstMatches, isUntouched, outcome } from './aiosMatch'

const row = (id: string, patch: Partial<DepartmentRow> = {}): DepartmentRow => ({
  id,
  nameZh: null,
  nameEn: null,
  icon: null,
  memberCount: 0,
  ...patch,
})
const group = (id: string, names: string[]): AiosEntity => ({
  name: id,
  departments: names.map((name, i) => ({ id: `${id}-${i}`, parent: null, company: null, name })),
})

describe('matching departments with AIOS', () => {
  it('starts from what is matched already, then from equal names in either language', () => {
    const entity = group('g', ['IT Department', ' human  RESOURCES ', '设计部', 'Kitchen'])
    const rows = [
      row('tech', { nameZh: '技术部', aiosId: 'g-0' }),
      row('hr', { nameZh: '人事部', nameEn: 'Human Resources' }),
      row('design', { nameZh: '设计部' }),
      row('ceo', { nameZh: '总裁办' }),
    ]
    const matches = firstMatches(rows, entity)
    expect(matches).toEqual({ tech: 'g-0', hr: 'g-1', design: 'g-2' })
    expect(outcome(rows, entity, matches).added.map((a) => a.name)).toEqual(['Kitchen'])
    // 对到的 AIOS 部门没了：不算对上
    expect(firstMatches([row('old', { aiosId: 'gone' })], entity)).toEqual({})
  })

  it('lets go of a wrong match although the name is the one from AIOS', () => {
    const entity = group('g', ['R&D Department'])
    const hall = row('hall', { nameZh: '前厅部', nameEn: 'R&D Department', aiosId: 'g-0', memberCount: 1 })
    expect(firstMatches([hall], entity)).toEqual({ hall: 'g-0' })
    const after = outcome([hall], entity, {})
    expect(after).toMatchObject({ auto: {}, merged: {} })
    expect(after.added.map((a) => a.name)).toEqual(['R&D Department'])
  })

  it('merges an untouched department AIOS added into the one picked instead', () => {
    const entity = group('g', ['Marketing Department'])
    const added = row('new', { nameEn: 'Marketing Department', aiosId: 'g-0' })
    const ours = row('ours', { nameZh: '市场部', memberCount: 3 })
    expect(outcome([added, ours], entity, { ours: 'g-0' })).toMatchObject({ merged: { new: 'ours' }, auto: {}, added: [] })
    // 选回去：同名的自动对上，不并
    expect(outcome([added, ours], entity, {})).toMatchObject({ merged: {}, auto: { new: 'g-0' } })
    for (const patch of [{ memberCount: 1 }, { nameZh: '市场' }, { icon: '📣' }, { aiosId: null }]) {
      expect(isUntouched({ ...added, ...patch })).toBe(false)
    }
  })
})
