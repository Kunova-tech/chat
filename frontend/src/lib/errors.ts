import type { TFunction } from 'i18next'
import { ApiError } from '../api/client'

const KNOWN = new Set([
  'video_edit_unavailable',
  'video_edit_busy',
  'video_edit_failed',
  'invalid_video_edit',
  'invalid_credentials',
  'unauthenticated',
  'invite_not_found',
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
  'team_name_taken',
  'announcement_only',
  'not_member',
  'conversation_not_found',
  'cannot_leave',
  'cannot_add_to_dm',
  'not_team_member',
  'not_author',
  'message_not_found',
  'message_deleted',
  'edit_expired',
  'recall_expired',
  'too_many_pins',
  'recipient_inactive',
  'cannot_forward',
  'invalid_emoji',
  'file_too_large',
  'file_empty',
  'file_not_found',
  'invalid_attachment',
  'invalid_subscription',
  'aborted',
  'not_found',
  'employee_not_found',
  'email_taken',
  'department_name_taken',
  'department_in_use',
  'department_not_found',
  'department_name_required',
  'departments_follow_aios',
  'department_from_aios',
  'aios_changed',
  'aios_match_twice',
  'aios_not_configured',
  'aios_unreachable',
  'aios_key_rejected',
  'aios_not_ready',
  'aios_bad_answer',
  'work_unavailable',
  'work_no_account',
  'work_gone',
  'work_changed',
  'work_not_yours',
  'work_not_your_team',
  'work_due_past',
  'work_due_far',
  'work_later_date_required',
  'work_late_reason_required',
  'work_priority_gone',
  'work_too_long',
  'work_too_many_files',
  'work_undo_gone',
  'work_undo_late',
  'work_file_gone',
  'work_file_empty',
  'work_file_too_large',
  'work_file_storage',
  'aios_entity_missing',
  'aios_empty_list',
  'aios_merchant_disabled',
  'aios_merchant_not_active',
  'aios_entity_taken',
  'aios_entity_required',
  'aios_already_linked',
  'aios_not_linked',
  'cannot_target_self',
  'employee_disabled',
  'temp_password_expired',
  'same_as_temporary',
  'password_already_set',
  'password_change_required',
  'last_superadmin',
  'company_name_taken',
  'company_not_found',
  'company_disabled',
  'company_has_platform_admin',
  'company_not_disabled',
  'company_delete_blocked',
  'cannot_delete_own_company',
  'cannot_disable_own_company',
  'release_version_changed',
  'release_not_found',
  'cannot_target_platform_admin',
  'admin_not_found',
  'calls_unavailable',
  'event_not_found',
  'not_organizer',
  'organizer_cannot_respond',
  'online_needs_conversation',
  'invalid_range',
  'drive_full',
  'drive_name_taken',
  'drive_forbidden',
  'drive_item_not_found',
  'drive_bad_target',
  'drive_too_deep',
  'drive_invalid_share',
  'drive_folder',
  'drive_team_full',
  'drive_channel_no_share',
  'drive_no_preview',
  'drive_preview_too_large',
  'drive_zip_too_large',
  'drive_version_type',
  'drive_version_not_found',
  'drive_comment_not_found',
  'drive_comment_reply',
  'not_channel_member',
  'preview_unavailable',
  'preview_failed',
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
  if ((field === 'password' || field === 'newPassword') && code === 'length') return t('errors.field.password_short')
  if ((field === 'password' || field === 'newPassword') && code === 'invalid') return t('errors.field.password_case')
  return t(`errors.field.${code}`, { defaultValue: t('errors.unknown') })
}

/** 填的邮箱已经有账号了（409 email_taken，不管哪家公司）：显示在邮箱框下面。别的错误返回 undefined */
export function emailConflict(error: unknown, t: TFunction): string | undefined {
  if (!(error instanceof ApiError) || error.status !== 409) return undefined
  if (error.code === 'email_taken') return t('admin.emailTaken')
  return undefined
}
