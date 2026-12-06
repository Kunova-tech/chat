/**
 * 新密码的规则，和后端 Dtos.PASSWORD_RULE 一样：至少 6 个字符，要有大写和小写英文字母。
 * 返回不符合的那一条（翻译键在 errors.field 下），符合时返回 undefined。
 */
export function passwordProblem(password: string): 'password_short' | 'password_case' | undefined {
  if (password.length < 6) return 'password_short'
  if (!/[a-z]/.test(password) || !/[A-Z]/.test(password)) return 'password_case'
  return undefined
}
