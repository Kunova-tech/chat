/** 资料卡上的部门、电话：几个地方（资料卡、个人资料、管理后台）共用的小工具 */

/** 电话的规则，和后端 Dtos.PHONE_RULE 一样：最多 32 个字符，只能有数字、空格和 + - ( ) */
export const PHONE_MAX = 32

export const validPhone = (text: string) => text.length <= PHONE_MAX && /^[0-9 +()-]*$/.test(text)

/** 拨号链接：tel: 后面只留数字和 + */
export const telHref = (phone: string) => `tel:${phone.replace(/[^0-9+]/g, '')}`

/**
 * 部门的中文名。库里存的是管理员填的英文名，中文界面只显示这里的中文，英文界面照旧显示英文。
 * 以后加了新部门要中文名，就在这里加一行（键写英文名的大写）；没有对照的部门两种界面都显示原来的名字
 */
const DEPARTMENT_ZH: Record<string, string> = {
  'ACCOUNT & FINANCE DEPARTMENT': '财务部',
  CEO: '总裁办',
  'DESIGN DEPARTMENT': '设计部',
  'FRONT OF HOUSE DEPARTMENT': '前厅部',
  'HUMAN RESOURCE DEPARTMENT': '人事部',
  'KITCHEN SUPPORT DEPARTMENT': '厨房支援部',
  'MARKETING DEPARTMENT': '市场部',
  'MULTIMEDIA DEPARTMENT': '多媒体部',
  'PRODUCTION DEPARTMENT': '生产部',
  'TECHNOLOGY DEPARTMENT': '技术部',
}

const english = (language: string) => language.startsWith('en')

/** 界面上显示的部门名：中文界面有对照就换成中文 */
export function departmentLabel(name: string | null | undefined, language: string): string {
  const text = name ?? ''
  if (english(language)) return text
  // 没有对照的原样返回（不去空格）：输入框边打字边显示，去了空格就打不出「HUMAN RESOURCE」中间那个空格
  return DEPARTMENT_ZH[text.trim().toUpperCase()] ?? text
}

/** 反过来：中文界面里在输入框打了某个部门的中文名，存的时候换回英文名；别的原样 */
export function departmentFromLabel(text: string, language: string): string {
  if (english(language)) return text
  const typed = text.trim()
  const found = Object.entries(DEPARTMENT_ZH).find(([, zh]) => zh === typed)
  return found ? found[0] : text
}
