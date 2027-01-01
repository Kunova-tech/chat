import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  connectCompany,
  disconnectCompany,
  keepCompany,
  useAiosDirectory,
  usePlatformAction,
  type PlatformCompany,
} from '../api/platform'
import { formatListTime } from '../lib/format'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import { SelectMenu } from '../ui/SelectMenu'
import { canOpen, needsDecision } from './aiosGroups'

/**
 * 一家公司和 AIOS（ADR-0042）：连着谁、几个部门、几点更新的，能断开；以前开的、还没连的能在这里连上。
 * 商户在 AIOS 停用了（或者找不到了）：只提醒，「先留着」还是「停用这家公司」由超级管理员按
 */
export function CompanyAios({ company, onDisable }: { company: PlatformCompany; onDisable: () => void }) {
  const { t, i18n } = useTranslation()
  const directory = useAiosDirectory().data
  const [dialog, setDialog] = useState<'connect' | 'disconnect' | null>(null)
  const act = usePlatformAction((job: () => Promise<unknown>) => job())
  const aios = company.aios
  if (!aios && (!directory?.configured || company.disabled)) return null

  const open = (which: 'connect' | 'disconnect') => {
    act.reset()
    setDialog(which)
  }
  const time = aios && formatListTime(aios.lastOkAt, i18n.language, t('chat.yesterday'))

  return (
    <>
      {aios && needsDecision(company) && (
        <section className="manage-card platform-decide" aria-labelledby="company-decide-title" role="status">
          <h2 id="company-decide-title" className="manage-card-title">
            {t(aios.problem === 'merchant_disabled' ? 'platform.aios.disabledTitle' : 'platform.aios.missingTitle')}
          </h2>
          <p className="manage-card-hint">{t('platform.aios.decideText')}</p>
          <div className="platform-decide-buttons">
            <Button size="small" variant="quiet" busy={act.isPending && !dialog} onClick={() => act.mutate(() => keepCompany(company.id))}>
              {t('platform.aios.keep')}
            </Button>
            {!company.own && (
              <Button size="small" variant="quiet" className="danger-outline" onClick={onDisable}>
                {t('platform.dangerTitle')}
              </Button>
            )}
          </div>
        </section>
      )}
      {!dialog && <ErrorNotice error={act.error} />}
      <section className="manage-card platform-aios" aria-labelledby="company-aios-title">
        <div className="manage-row">
          <div className="manage-row-text">
            <h2 id="company-aios-title" className="manage-card-title">
              {t(aios ? 'platform.aios.linkedTitle' : 'platform.aios.unlinkedTitle')}
            </h2>
            {aios ? (
              <>
                <p className="platform-aios-path">
                  {[aios.merchantName, aios.entityName].filter((x, i, all) => x && all.indexOf(x) === i).join(' › ')}
                </p>
                <p className={`manage-card-hint${aios.problem ? ' is-warn' : ''}`}>
                  {aios.problem
                    ? t('platform.aios.two', { first: t(`errors.aios_${aios.problem}`), second: t('admin.aios.stale', { time }) })
                    : [t('admin.aios.departmentCount', { count: aios.departmentCount }), t('platform.aios.updated', { time })].join(' · ')}
                </p>
              </>
            ) : (
              <p className="manage-card-hint">{t('platform.aios.unlinkedHint')}</p>
            )}
          </div>
          <Button variant="quiet" size="small" onClick={() => open(aios ? 'disconnect' : 'connect')}>
            {t(aios ? 'platform.aios.disconnect' : 'platform.aios.connect')}
          </Button>
        </div>
      </section>

      <Dialog
        open={dialog === 'disconnect'}
        title={t('platform.aios.disconnectTitle', { name: company.name })}
        onClose={() => setDialog(null)}
        actions={
          <>
            <Button variant="quiet" onClick={() => setDialog(null)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="danger"
              busy={act.isPending}
              onClick={() => act.mutate(() => disconnectCompany(company.id), { onSuccess: () => setDialog(null) })}
            >
              {t('platform.aios.disconnect')}
            </Button>
          </>
        }
      >
        <p className="dialog-text">{t('platform.aios.disconnectText')}</p>
        <ErrorNotice error={act.error} />
      </Dialog>
      {dialog === 'connect' && <ConnectDialog company={company} onClose={() => setDialog(null)} />}
    </>
  )
}

/** 给以前开的公司连上 AIOS 的一个集团或公司：只列还没开过、商户在用的 */
function ConnectDialog({ company, onClose }: { company: PlatformCompany; onClose: () => void }) {
  const { t } = useTranslation()
  const directory = useAiosDirectory()
  const [entityId, setEntityId] = useState('')
  const connect = usePlatformAction(() => connectCompany(company.id, entityId))
  const options = (directory.data?.merchants ?? [])
    .flatMap((m) =>
      m.entities
        .filter((e) => !e.companyId && canOpen(m, e))
        .map((e) => ({ value: e.id, label: e.name, hint: `${m.name} · ${t('admin.aios.departmentCount', { count: e.departmentCount })}` })),
    )
  return (
    <Dialog
      open
      title={t('platform.aios.connectTitle', { name: company.name })}
      onClose={onClose}
      actions={
        <>
          <Button variant="quiet" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button disabled={!entityId} busy={connect.isPending} onClick={() => connect.mutate(undefined, { onSuccess: onClose })}>
            {t('platform.aios.connect')}
          </Button>
        </>
      }
    >
      <p className="dialog-text">{t('platform.aios.connectText')}</p>
      {options.length > 0 ? (
        <SelectMenu
          value={entityId}
          label={t('platform.aios.pick')}
          options={[{ value: '', label: t('platform.aios.pick') }, ...options]}
          onChange={setEntityId}
        />
      ) : (
        !directory.isPending && <p className="empty">{t('platform.aios.nothingLeft')}</p>
      )}
      {directory.data?.problem && <p className="field-hint">{t(`errors.aios_${directory.data.problem}`)}</p>}
      <ErrorNotice error={connect.error} />
    </Dialog>
  )
}
