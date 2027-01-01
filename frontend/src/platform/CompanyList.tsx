import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import type { AiosMerchant, AiosPlace, PlatformCompany } from '../api/platform'
import { Button } from '../ui/Button'
import { canOpen, needsDecision, type CompanyGroup } from './aiosGroups'
import { CompanyLogo } from './CompanyLogo'

/**
 * 公司名单（ADR-0042）：连着 AIOS 时按商户分段，段名是商户；还没开的那一行右边是「开通 chat」。
 * 没填 AIOS 的服务器只有一段，没有段名。to 是点一家去哪里（电脑上选中它，手机上进它的页面）
 */
export function CompanyList({
  groups,
  grouped,
  pickedId,
  to,
  onOpen,
}: {
  groups: CompanyGroup[]
  grouped: boolean
  pickedId?: string
  to: (company: PlatformCompany) => string
  onOpen: (merchant: AiosMerchant, place: AiosPlace) => void
}) {
  const { t } = useTranslation()
  return (
    <div className="platform-groups">
      {groups.map((g, i) => (
        <section key={g.key} aria-labelledby={grouped ? `merchant-${i}` : undefined}>
          {grouped && (
            <h3 id={`merchant-${i}`} className="platform-merchant name-clip">
              {g.merchant ?? t('platform.aios.unlinked')}
            </h3>
          )}
          <ul className="platform-list">
            {g.rows.map((row) =>
              'company' in row ? (
                <CompanyItem key={row.company.id} company={row.company} to={to(row.company)} current={pickedId === row.company.id} />
              ) : (
                <li key={row.place.id} className="platform-item is-unopened">
                  <CompanyLogo name={row.place.name} small />
                  <span className="employee-item-text">
                    <span className="employee-item-name">
                      <span className="name-clip">{row.place.name}</span>
                    </span>
                  </span>
                  {canOpen(row.merchant, row.place) ? (
                    <Button
                      variant="quiet"
                      size="small"
                      aria-label={t('platform.aios.openFor', { name: row.place.name })}
                      onClick={() => onOpen(row.merchant, row.place)}
                    >
                      {t('platform.aios.open')}
                    </Button>
                  ) : (
                    <span className="platform-item-count" title={t('platform.aios.pendingHint')}>
                      {t('platform.aios.pending')}
                    </span>
                  )}
                </li>
              ),
            )}
          </ul>
        </section>
      ))}
    </div>
  )
}

function CompanyItem({ company: c, to, current }: { company: PlatformCompany; to: string; current: boolean }) {
  const { t } = useTranslation()
  const ask = needsDecision(c)
  return (
    <li>
      <Link to={to} replace className={`platform-item${c.disabled ? ' is-disabled' : ''}`} aria-current={current ? 'page' : undefined}>
        <CompanyLogo name={c.name} small />
        <span className="employee-item-text">
          <span className="employee-item-name">
            <span className="name-clip">{c.name}</span>
          </span>
        </span>
        {ask && <span className="aios-dot" role="img" aria-label={t('platform.aios.dot')} title={t('platform.aios.dot')} />}
        {/* 右边一列只放人数（停用的写「已停用」），读屏念全 */}
        <span className="platform-item-count" aria-hidden="true">
          {c.disabled ? t('platform.state.disabled') : c.employeeCount}
        </span>
        <span className="visually-hidden">
          {[
            t('platform.people', { count: c.employeeCount }),
            c.disabled ? t('platform.state.disabled') : c.own ? t('platform.own') : '',
          ]
            .filter(Boolean)
            .join(' · ')}
        </span>
      </Link>
    </li>
  )
}
