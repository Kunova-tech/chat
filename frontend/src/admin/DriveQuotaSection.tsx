import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useDriveQuota, useSetDriveQuota, useSetTeamDriveQuota, useTeamDriveQuota, type DriveUsage } from '../api/drive'
import { formatSize } from '../api/files'
import { Button } from '../ui/Button'
import { ErrorNotice } from '../ui/ErrorNotice'
import { TextField } from '../ui/Field'

const GB = 1024 ** 3

/** 员工面板里的「网盘空间」：看他用了多少，单独调他的空间（GB），或者改回默认 */
export function DriveQuotaSection({ userId }: { userId: string }) {
  const { t } = useTranslation()
  return <QuotaForm id="ep-drive" title={t('drive.quota')} usage={useDriveQuota(userId)} save={useSetDriveQuota(userId)} />
}

/** 管理团队页里的「团队空间」：这个团队所有频道文件库一起用多少（默认 20 GB，不算个人空间） */
export function TeamDriveQuotaSection({ teamId }: { teamId: string }) {
  const { t } = useTranslation()
  return <QuotaForm id="team-drive" title={t('drive.teamSpace')} usage={useTeamDriveQuota(teamId)} save={useSetTeamDriveQuota(teamId)} />
}

function QuotaForm({ id, title, usage, save }: {
  id: string
  title: string
  usage: { data?: DriveUsage; error: unknown }
  save: { mutate: (bytes: number | null, o?: { onSuccess?: () => void }) => void; isPending: boolean; error: unknown }
}) {
  const { t, i18n } = useTranslation()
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
    <section className="employee-section" aria-labelledby={id}>
      <h3 id={id}>{title}</h3>
      {/* 用了多少：上面一行「已用 … / 共 …」，下面一条用量条 */}
      {usage.data && (
        <div
          className="quota-usage"
          aria-label={t('drive.quotaUsed', { used: formatSize(usage.data.used, i18n.language), quota: formatSize(usage.data.quota, i18n.language) })}
          role="group"
        >
          <div className="quota-usage-line" aria-hidden="true">
            <span className="quota-used">{t('drive.quotaUsedNow', { used: formatSize(usage.data.used, i18n.language) })}</span>
            <span className="field-hint">{t('drive.quotaOf', { quota: formatSize(usage.data.quota, i18n.language) })}</span>
          </div>
          <span className="quota-bar" aria-hidden="true">
            <span style={{ width: `${Math.min(100, usage.data.quota ? (usage.data.used / usage.data.quota) * 100 : 0)}%` }} />
          </span>
        </div>
      )}
      {/* 一行：左边空间输入框（后面写 GB），右边改回默认、保存 */}
      <form className="quota-form" onSubmit={submit}>
        <TextField
          label={t('drive.quotaGb')}
          type="number"
          inputMode="decimal"
          min={0}
          step={0.5}
          value={value}
          onChange={(e) => setTyped(e.target.value)}
        />
        <span className="quota-unit" aria-hidden="true">GB</span>
        <Button type="button" variant="quiet" size="small" onClick={() => save.mutate(null, { onSuccess: () => setTyped(null) })}>
          {t('drive.quotaDefault')}
        </Button>
        <Button type="submit" size="small" disabled={!valid || value === current} busy={save.isPending}>
          {t('drive.quotaSave')}
        </Button>
      </form>
      <ErrorNotice error={usage.error ?? save.error} />
    </section>
  )
}
