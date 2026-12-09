import { useMemo } from 'react'
import { useEmployees, type Employee } from '../api/admin'

/**
 * 部门下拉里的选项：现有员工用过的部门。去掉前后空格、空的不要，大小写不同的算一个（留最先出现的写法），
 * 再按名字排序。没有单独的「部门」表，新部门在某个员工身上填了以后，下次就出现在这里
 */
export function departmentOptions(employees: Employee[] | undefined): string[] {
  const seen = new Map<string, string>()
  for (const e of employees ?? []) {
    const name = e.department?.trim()
    if (name && !seen.has(name.toLowerCase())) seen.set(name.toLowerCase(), name)
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b))
}

/** 员工列表（管理后台本来就在拉）里出来的部门选项 */
export function useDepartmentOptions(): string[] {
  const employees = useEmployees().data
  return useMemo(() => departmentOptions(employees), [employees])
}
