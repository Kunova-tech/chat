import type { TFunction } from 'i18next'
import { ApiError } from '../api/client'

const KNOWN = new Set([
  'invalid_credentials',
  'email_not_verified',
  'too_many_attempts',
  'policy_outdated',
  'token_invalid',
  'invite_invalid',
  'team_not_found',
  'forbidden',
  'last_admin',
  'csrf_invalid',
  'validation_failed',
  'network',
  'channel_name_taken',
  'not_member',
  'conversation_not_found',
  'cannot_leave',
  'cannot_add_to_dm',
  'not_team_member',
  'not_author',
  'message_not_found',
  'message_deleted',
  'invalid_emoji',
  'file_too_large',
  'file_empty',
  'file_not_found',
  'invalid_attachment',
  'invalid_subscription',
  'aborted',
])

/** 把接口错误码翻成用户能看懂的一句话 */
export function errorMessage(error: unknown, t: TFunction): string {
  if (error instanceof ApiError && KNOWN.has(error.code)) {
    if (error.code === 'too_many_attempts') {
      return t('errors.too_many_attempts', { minutes: Math.max(1, Math.ceil((error.retryAfter ?? 60) / 60)) })
    }
    return t(`errors.${error.code}`)
  }
  return t('errors.unknown')
}

/** 字段级错误：后端 fields 里的错误码翻成文字 */
export function fieldError(error: unknown, field: string, t: TFunction): string | undefined {
  if (!(error instanceof ApiError)) return undefined
  const code = error.fields[field]
  if (!code) return undefined
  if (field === 'password' && code === 'length') return t('errors.field.password_short')
  return t(`errors.field.${code}`, { defaultValue: t('errors.unknown') })
}
