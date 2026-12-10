import type { Department } from '../api/types'

/** 资料卡上的部门、电话：几个地方（资料卡、个人资料、管理后台）共用的小工具 */

/** 电话的规则，和后端 Dtos.PHONE_RULE 一样：最多 32 个字符，只能有数字、空格和 + - ( ) */
export const PHONE_MAX = 32

export const validPhone = (text: string) => text.length <= PHONE_MAX && /^[0-9 +()-]*$/.test(text)

/** 拨号链接：tel: 后面只留数字和 + */
export const telHref = (phone: string) => `tel:${phone.replace(/[^0-9+]/g, '')}`

/**
 * 界面上显示的部门名：中文界面用中文名，英文界面用英文名；缺的那个用另一个顶上（ADR-0026）。
 * 部门名由管理员在「部门」页填，这里不写死任何部门
 */
export function departmentLabel(department: Department | null | undefined, language: string): string {
  if (!department) return ''
  const zh = department.nameZh?.trim() || ''
  const en = department.nameEn?.trim() || ''
  return language.startsWith('en') ? en || zh : zh || en
}
