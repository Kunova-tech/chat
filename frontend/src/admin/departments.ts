import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useDepartments } from '../api/admin'
import type { Department } from '../api/types'
import { departmentLabel } from '../profile/details'

/**
 * 部门下拉里的选项：「部门」页里的部门，按界面语言显示一个名字（中文界面中文名、英文界面英文名，缺了用另一个），
 * 按显示的名字排序、去掉重复的。交给服务器的也是这个名字，服务器按中文名或英文名找到部门（ADR-0026）；
 * 只能从列表里选、不能打字（ui/PickField.tsx）：新部门先在「部门」页建好
 */
export function departmentOptions(departments: Department[] | undefined, language = 'en'): string[] {
  const seen = new Map<string, string>()
  for (const d of departments ?? []) {
    const name = departmentLabel(d, language)
    if (name && !seen.has(name.toLowerCase())) seen.set(name.toLowerCase(), name)
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b, language))
}

/** 管理后台用的部门选项（跟着界面语言变） */
export function useDepartmentOptions(): string[] {
  const { i18n } = useTranslation()
  const language = i18n.language
  const departments = useDepartments().data
  // AIOS 已经删了的部门不再给选（ADR-0042）
  return useMemo(() => departmentOptions(departments?.filter((d) => !d.aiosGone), language), [departments, language])
}

/** 当前界面语言以外的那个名字；只填了一个的返回空（上面已经显示它了） */
export function otherName(d: Department, language: string) {
  if (!d.nameZh || !d.nameEn) return ''
  return language.startsWith('zh') ? d.nameEn : d.nameZh
}
