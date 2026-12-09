import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useEmployees, type Employee } from '../api/admin'
import { departmentFromLabel, departmentLabel } from '../profile/details'

/**
 * 部门下拉里的选项：现有员工用过的部门。去掉前后空格、空的不要，大小写不同的算一个（留最先出现的写法），
 * 再按界面上显示的名字排序（中文界面按中文名）。没有单独的「部门」表，新部门在某个员工身上填了以后，下次就出现在这里
 */
export function departmentOptions(employees: Employee[] | undefined, language = 'en'): string[] {
  const seen = new Map<string, string>()
  for (const e of employees ?? []) {
    const name = e.department?.trim()
    if (name && !seen.has(name.toLowerCase())) seen.set(name.toLowerCase(), name)
  }
  const label = (name: string) => departmentLabel(name, language)
  return [...seen.values()].sort((a, b) => label(a).localeCompare(label(b), language))
}

/** 员工列表（管理后台本来就在拉）里出来的部门选项，加上给下拉用的显示名和反过来的换算 */
export function useDepartmentOptions() {
  const { i18n } = useTranslation()
  const language = i18n.language
  const employees = useEmployees().data
  const options = useMemo(() => departmentOptions(employees, language), [employees, language])
  return {
    options,
    labelOf: (name: string) => departmentLabel(name, language),
    parse: (text: string) => departmentFromLabel(text, language),
  }
}
