/** 资料卡上的部门、职位、电话：几个地方（资料卡、个人资料、管理后台）共用的小工具 */

/** 电话的规则，和后端 Dtos.PHONE_RULE 一样：最多 32 个字符，只能有数字、空格和 + - ( ) */
export const PHONE_MAX = 32

export const validPhone = (text: string) => text.length <= PHONE_MAX && /^[0-9 +()-]*$/.test(text)

/** 「职位 · 部门」：没填的那项不显示，都没填返回空字符串 */
export function roleLine(jobTitle?: string | null, department?: string | null) {
  return [jobTitle, department].filter((part) => part && part.trim()).join(' · ')
}

/** 拨号链接：tel: 后面只留数字和 + */
export const telHref = (phone: string) => `tel:${phone.replace(/[^0-9+]/g, '')}`
