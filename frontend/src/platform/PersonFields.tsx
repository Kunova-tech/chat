import { useTranslation } from 'react-i18next'
import { emailConflict, fieldError } from '../lib/errors'
import { PHONE_MAX, validPhone } from '../profile/details'
import { TextField } from '../ui/Field'
import type { PersonForm } from './person'

/**
 * 管理员的四个框。fields 是每个框在接口里的字段名（错误按它找）：开公司是 adminName、adminEmail…，添加管理员是 displayName、email…
 * 部门在这里是普通输入框（超级管理员看不到那家公司的员工，没有现成的部门可选）；
 * 部门跟着 AIOS 的公司没有这一框（fields.department 不给），进去以后自己在管理后台选
 */
export function PersonFields({
  value,
  onChange,
  error,
  fields,
}: {
  value: PersonForm
  onChange: (next: PersonForm) => void
  error: unknown
  fields: Record<'name' | 'email' | 'phone', string> & { department?: string }
}) {
  const { t } = useTranslation()
  const set = (patch: Partial<PersonForm>) => onChange({ ...value, ...patch })
  const phoneInvalid = !validPhone(value.phone.trim())
  return (
    <>
      <TextField
        label={t('platform.person.name')}
        value={value.name}
        maxLength={80}
        autoComplete="off"
        error={fieldError(error, fields.name, t)}
        onChange={(e) => set({ name: e.target.value })}
      />
      <TextField
        label={t('platform.person.email')}
        type="email"
        value={value.email}
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        error={emailConflict(error, t) ?? fieldError(error, fields.email, t)}
        onChange={(e) => set({ email: e.target.value })}
      />
      <TextField
        label={t('platform.person.phone')}
        type="tel"
        inputMode="tel"
        value={value.phone}
        maxLength={PHONE_MAX}
        autoComplete="off"
        error={phoneInvalid ? t('profile.phoneInvalid') : fieldError(error, fields.phone, t)}
        onChange={(e) => set({ phone: e.target.value })}
      />
      {fields.department && (
        <TextField
          label={t('platform.person.department')}
          value={value.department}
          maxLength={64}
          autoComplete="off"
          error={fieldError(error, fields.department, t)}
          onChange={(e) => set({ department: e.target.value })}
        />
      )}
    </>
  )
}
