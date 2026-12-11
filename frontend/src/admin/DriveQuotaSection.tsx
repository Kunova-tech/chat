import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useDriveQuota, useSetDriveQuota } from '../api/drive'
import { formatSize } from '../api/files'
import { Button } from '../ui/Button'
import { ErrorNotice } from '../ui/ErrorNotice'
import { TextField } from '../ui/Field'

const GB = 1024 ** 3

/** 员工面板里的「网盘空间」：看他用了多少，单独调他的空间（GB），或者改回默认 */
export function DriveQuotaSection({ userId }: { userId: string }) {
  const { t, i18n } = useTranslation()
  const usage = useDriveQuota(userId)
  const save = useSetDriveQuota(userId)
  const [typed, setTyped] = useState<string | null>(null)
  const current = usage.data ? String(Math.round((usage.data.quota / GB) * 10) / 10) : ''
  const value = typed ?? current
  const gb = Number(value)
  const valid = value.trim() !== '' && Number.isFinite(gb) && gb >= 0 && gb <= 10_000
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (valid) save.mutate(Math.round(gb * GB), { onSuccess: () => setTyped(null) })
  }
  return (
    <section className="employee-section" aria-labelledby="ep-drive">
      <h3 id="ep-drive">{t('drive.quota')}</h3>
      {usage.data && (
        <p className="field-hint">
          {t('drive.quotaUsed', { used: formatSize(usage.data.used, i18n.language), quota: formatSize(usage.data.quota, i18n.language) })}
        </p>
      )}
      <form className="employee-line" onSubmit={submit}>
        <TextField
          label={t('drive.quotaGb')}
          type="number"
          inputMode="decimal"
          min={0}
          step={0.5}
          value={value}
          onChange={(e) => setTyped(e.target.value)}
        />
        <Button type="submit" size="small" disabled={!valid || value === current} busy={save.isPending}>
          {t('drive.quotaSave')}
        </Button>
        <Button type="button" variant="quiet" size="small" onClick={() => save.mutate(null, { onSuccess: () => setTyped(null) })}>
          {t('drive.quotaDefault')}
        </Button>
      </form>
      <ErrorNotice error={usage.error ?? save.error} />
    </section>
  )
}
