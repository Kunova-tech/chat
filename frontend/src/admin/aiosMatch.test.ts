import { describe, expect, it } from 'vitest'
import type { DepartmentRow } from '../api/admin'
import type { AiosEntity } from '../api/aios'
import { firstEntity, firstMatches, isUntouched, outcome } from './aiosMatch'

const row = (id: string, patch: Partial<DepartmentRow> = {}): DepartmentRow => ({
  id,
  nameZh: null,
  nameEn: null,
  icon: null,
  memberCount: 0,
  ...patch,
})
const group = (id: string, names: string[], type: AiosEntity['type'] = 'group'): AiosEntity => ({
  id,
  type,
  name: id,
  departments: names.map((name, i) => ({ id: `${id}-${i}`, parentId: null, name })),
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

  it('looks at the linked entity first, then at a group that has departments', () => {
    const list = [group('c', ['Kitchen'], 'company'), group('empty', []), group('g', ['IT'])]
    expect(firstEntity(list)?.id).toBe('g')
    expect(firstEntity(list, 'c')?.id).toBe('c')
    expect(firstEntity([list[0], list[1]])?.id).toBe('c')
    expect(firstEntity([list[1]])).toBeNull()
  })
})
