import { describe, expect, it } from 'vitest'
import type { Employee } from '../api/admin'
import { departmentFromLabel, departmentLabel } from '../profile/details'
import { departmentOptions } from './departments'

const person = (department?: string | null): Employee => ({
  id: String(Math.random()),
  displayName: 'X',
  email: 'x@example.com',
  status: 'active',
  superadmin: false,
  passwordSet: true,
  lastSignInAt: null,
  createdAt: '2026-11-01T08:00:00Z',
  avatarUrl: null,
  department,
})

describe('departmentOptions', () => {
  it('trims, drops empty ones, merges different capitalization and sorts', () => {
    const list = [person('Sales'), person(' Finance '), person('finance'), person(''), person('  '), person(null), person(undefined), person('engineering')]

    expect(departmentOptions(list)).toEqual(['engineering', 'Finance', 'Sales'])
  })

  it('keeps the first spelling it sees', () => {
    expect(departmentOptions([person('FINANCE'), person('Finance')])).toEqual(['FINANCE'])
  })

  it('has nothing before the list has loaded', () => {
    expect(departmentOptions(undefined)).toEqual([])
  })
})

describe('department names in Chinese', () => {
  it('shows the Chinese name in Chinese, the stored name in English, and leaves unknown ones alone', () => {
    expect(departmentLabel('TECHNOLOGY DEPARTMENT', 'zh')).toBe('技术部')
    expect(departmentLabel(' Technology Department ', 'zh')).toBe('技术部')
    expect(departmentLabel('CEO', 'zh')).toBe('总裁办')
    expect(departmentLabel('TECHNOLOGY DEPARTMENT', 'en')).toBe('TECHNOLOGY DEPARTMENT')
    expect(departmentLabel('法务部', 'zh')).toBe('法务部')
    expect(departmentLabel(null, 'zh')).toBe('')
  })

  it('turns a typed Chinese name back into the English one, only in Chinese', () => {
    expect(departmentFromLabel('前厅部', 'zh')).toBe('FRONT OF HOUSE DEPARTMENT')
    expect(departmentFromLabel(' 人事部 ', 'zh')).toBe('HUMAN RESOURCE DEPARTMENT')
    expect(departmentFromLabel('人事', 'zh')).toBe('人事')
    expect(departmentFromLabel('人事部', 'en')).toBe('人事部')
  })

  it('sorts the options by the name people see', () => {
    const list = [person('TECHNOLOGY DEPARTMENT'), person('ACCOUNT & FINANCE DEPARTMENT')]
    expect(departmentOptions(list, 'en')).toEqual(['ACCOUNT & FINANCE DEPARTMENT', 'TECHNOLOGY DEPARTMENT'])
    expect(departmentOptions(list, 'zh').map((d) => departmentLabel(d, 'zh'))).toEqual(['财务部', '技术部'])
  })
})

it('keeps spaces while someone is still typing a department with no Chinese name', () => {
  expect(departmentLabel('HUMAN ', 'zh')).toBe('HUMAN ')
})
