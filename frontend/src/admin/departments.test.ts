import { describe, expect, it } from 'vitest'
import type { Department } from '../api/types'
import { departmentLabel } from '../profile/details'
import { departmentOptions } from './departments'

const dept = (nameZh: string | null, nameEn: string | null, id = `${nameZh}-${nameEn}`): Department => ({ id, nameZh, nameEn })

describe('departmentLabel', () => {
  it('shows the name for the interface language, falling back to the other one', () => {
    const both = dept('财务部', 'Finance')
    expect(departmentLabel(both, 'zh')).toBe('财务部')
    expect(departmentLabel(both, 'en')).toBe('Finance')
    expect(departmentLabel(dept(null, 'Logistics'), 'zh')).toBe('Logistics')
    expect(departmentLabel(dept('采购部', null), 'en')).toBe('采购部')
    expect(departmentLabel(dept('  ', 'Ops'), 'zh')).toBe('Ops')
  })

  it('is empty without a department', () => {
    expect(departmentLabel(null, 'zh')).toBe('')
    expect(departmentLabel(undefined, 'en')).toBe('')
  })
})

describe('departmentOptions', () => {
  const list = [dept('技术部', 'Technology'), dept('财务部', 'Finance'), dept(null, 'Logistics'), dept('采购部', null)]

  it('lists one name per department in the interface language, sorted', () => {
    expect(departmentOptions(list, 'zh')).toEqual(['财务部', '采购部', '技术部', 'Logistics'])
    expect(departmentOptions(list, 'en')).toEqual(['Finance', 'Logistics', 'Technology', '采购部'])
  })

  it('drops repeated names and copes with no list yet', () => {
    expect(departmentOptions([dept(null, 'Ops', 'a'), dept('ops', null, 'b')], 'zh')).toEqual(['Ops'])
    expect(departmentOptions(undefined)).toEqual([])
  })
})
