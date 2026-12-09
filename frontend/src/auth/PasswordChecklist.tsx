import { useTranslation } from 'react-i18next'
import { CheckIcon } from '../ui/icons'

/**
 * 新密码的规则逐条打勾（2026-12 改版草图）：够长、有大写也有小写、两次一样。
 * 规则和 passwordRule.ts、后端一样，这里只是给人看的
 */
export function PasswordChecklist({ password, confirm }: { password: string; confirm: string }) {
  const { t } = useTranslation()
  const rules = [
    { key: 'length', ok: password.length >= 6 },
    { key: 'case', ok: /[a-z]/.test(password) && /[A-Z]/.test(password) },
    { key: 'same', ok: confirm.length > 0 && confirm === password },
  ]
  return (
    <ul className="password-checklist" aria-label={t('auth.checklist.label')}>
      {rules.map((r) => (
        <li key={r.key} className={r.ok ? 'is-ok' : undefined}>
          <span className="password-check" aria-hidden="true">
            {r.ok && <CheckIcon width={12} height={12} />}
          </span>
          {t(`auth.checklist.${r.key}`)}
          <span className="visually-hidden">{r.ok ? t('auth.checklist.met') : t('auth.checklist.notMet')}</span>
        </li>
      ))}
    </ul>
  )
}
