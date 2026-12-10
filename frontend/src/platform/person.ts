import type { TFunction } from 'i18next'
import { emailConflict, fieldError } from '../lib/errors'
import { validPhone } from '../profile/details'

/** 管理员的资料：开公司和添加管理员都填这四项（电话、部门可以空着） */
export interface PersonForm {
  name: string
  email: string
  phone: string
  department: string
}

export const emptyPerson: PersonForm = { name: '', email: '', phone: '', department: '' }

/** 表单能不能交：名字、邮箱要填，电话格式要对 */
export const personReady = (p: PersonForm) => p.name.trim() !== '' && p.email.trim() !== '' && validPhone(p.phone.trim())

/** 某个字段的错误已经显示在框下面了，就不再在下面显示一条总的错误 */
export function shownInFields(error: unknown, fields: string[], t: TFunction) {
  return emailConflict(error, t) !== undefined || fields.some((field) => fieldError(error, field, t))
}
