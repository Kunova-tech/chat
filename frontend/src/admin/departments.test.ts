import { describe, expect, it } from 'vitest'
import type { Employee } from '../api/admin'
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
