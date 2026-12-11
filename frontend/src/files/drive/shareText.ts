import type { TFunction } from 'i18next'
import type { ShareTarget } from '../../api/drive'

/** 「只有你」或者「周航、陈予 可以查看」「林晓 等 3 个」 */
export function shareSummary(shares: ShareTarget[], t: TFunction) {
  if (shares.length === 0) return t('drive.onlyYou')
  const names = shares.slice(0, 2).map((s) => s.name).join(t('drive.listSep'))
  if (shares.length > 2) return t('drive.andMore', { names, count: shares.length })
  const roles = new Set(shares.map((s) => s.role))
  return roles.size === 1 ? t(`drive.summary.${shares[0].role ?? 'viewer'}`, { names }) : names
}
