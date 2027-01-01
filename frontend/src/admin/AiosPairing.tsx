import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAdminAction, type DepartmentRow } from '../api/admin'
import { matchAios, useAiosCatalog, type AiosState } from '../api/aios'
import { departmentLabel } from '../profile/details'
import { Button } from '../ui/Button'
import { ErrorNotice } from '../ui/ErrorNotice'
import { ArrowRightIcon } from '../ui/icons'
import { SelectMenu } from '../ui/SelectMenu'
import { AiosPageLink } from './AiosParts'
import { DepartmentIcon } from './DepartmentParts'
import { firstMatches, isUntouched, outcome, type Matches } from './aiosMatch'
import { otherName } from './departments'

/**
 * 部门对照表（ADR-0042）：chat 的每个部门是 AIOS 的哪一个，对错了在这里改。右边只有本公司连着的那个集团或公司的部门，
 * 没有地方换成别家（连谁由超级管理员在「所有公司」定）。员工不动，还在原来的部门里
 */
export function AiosPairing({
  departments,
  state,
  onClose,
}: {
  departments: DepartmentRow[]
  state: AiosState
  onClose: () => void
}) {
  const { t, i18n } = useTranslation()
  const lang = i18n.language
  const catalog = useAiosCatalog()
  // 改过的选择；没改过的用自动选好的
  const [edited, setEdited] = useState<Matches | null>(null)
  const save = useAdminAction((chosen: Matches) =>
    matchAios(Object.entries(chosen).map(([departmentId, aiosId]) => ({ departmentId, aiosId }))),
  )
  const entity = catalog.data && catalog.data.departments.length > 0 ? catalog.data : null

  // 只留还在的部门和还在 AIOS 里的选择：开着这页时两边都可能变
  const known = new Set(entity?.departments.map((a) => a.id))
  const picked = entity ? (edited ?? firstMatches(departments, entity)) : {}
  const matches = Object.fromEntries(
    Object.entries(picked).filter(([id, aiosId]) => known.has(aiosId) && departments.some((d) => d.id === id)),
  )
  const { auto, merged, added } = entity
    ? outcome(departments, entity, matches)
    : { auto: {} as Matches, merged: {} as Matches, added: [] }
  const owner = new Map(Object.entries(matches).map(([id, aiosId]) => [aiosId, departments.find((d) => d.id === id)]))
  const matched = Object.keys(matches).length + Object.keys(auto).length
  const left = departments.length - matched - Object.keys(merged).length
  const rows = [...departments].sort((a, b) => departmentLabel(a, lang).localeCompare(departmentLabel(b, lang), lang))

  const pick = (id: string, aiosId: string) => {
    if (!entity) return
    // 原来占着它的是自动加进来的空部门：让出来（保存时并掉）
    const next = Object.fromEntries(Object.entries(matches).filter(([, x]) => x !== aiosId))
    if (aiosId) next[id] = aiosId
    else delete next[id]
    setEdited(next)
  }

  return (
    <section className="aios-pairing" aria-labelledby="aios-pairing-title">
      <div className="aios-pairing-body">
        <header className="aios-head">
          <div>
            <h2 id="aios-pairing-title">{t('admin.aios.tableTitle')}</h2>
            <p>{t('admin.aios.lead')}</p>
          </div>
        </header>

        {catalog.isPending && <p className="empty">{t('admin.aios.loading')}</p>}
        {catalog.error && !catalog.data && (
          <div className="aios-failed">
            <ErrorNotice error={catalog.error} />
            <Button variant="quiet" size="small" busy={catalog.isFetching} onClick={() => void catalog.refetch()}>
              {t('common.retry')}
            </Button>
          </div>
        )}
        {catalog.data && !entity && <p className="empty">{t('admin.aios.noDepartments')}</p>}

        {entity && (
          <>
            <section className="dept-card" aria-labelledby="aios-ours">
              <div className="dept-card-head">
                <h3 id="aios-ours">{t('admin.aios.ours')}</h3>
                <span className="dept-sub">{t('admin.aios.departmentCount', { count: departments.length })}</span>
              </div>
              <ul className="aios-pairs">
                {rows.map((d) => {
                  const name = departmentLabel(d, lang)
                  const mine = matches[d.id] ?? ''
                  const into = departments.find((x) => x.id === merged[d.id])
                  const status = mine ? 'ok' : auto[d.id] ? 'auto' : into ? 'merged' : 'skip'
                  return (
                    <li key={d.id} className="aios-pair">
                      <span className="aios-side">
                        <DepartmentIcon department={d} />
                        <span className="aios-who">
                          <b>{name}</b>
                          <small>
                            {[otherName(d, lang), t('admin.departments.people', { count: d.memberCount })].filter(Boolean).join(' · ')}
                          </small>
                        </span>
                      </span>
                      <ArrowRightIcon width={16} height={16} aria-hidden="true" />
                      {into ? (
                        <span className="aios-pick aios-into">{t('admin.aios.into', { name: departmentLabel(into, lang) })}</span>
                      ) : (
                        <SelectMenu
                          className={mine ? 'aios-pick' : 'aios-pick is-empty'}
                          value={mine}
                          label={t('admin.aios.pickLabel', { name })}
                          options={[
                            { value: '', label: t('admin.aios.keep') },
                            ...entity.departments.map((a) => {
                              const other = owner.get(a.id)
                              const taken = other && other.id !== d.id && !isUntouched(other)
                              return {
                                value: a.id,
                                label: a.name,
                                hint: a.parent ?? undefined,
                                disabledReason: taken ? t('admin.aios.taken', { name: departmentLabel(other, lang) }) : undefined,
                              }
                            }),
                          ]}
                          onChange={(aiosId) => pick(d.id, aiosId)}
                        />
                      )}
                      <span className={`aios-tag is-${status}`}>{t(`admin.aios.status.${status}`)}</span>
                    </li>
                  )
                })}
              </ul>
            </section>

            {added.length > 0 && (
              <section className="dept-card" aria-labelledby="aios-added">
                <div className="dept-card-head">
                  <h3 id="aios-added">{t('admin.aios.addedTitle')}</h3>
                  <span className="dept-sub">{t('admin.aios.addedHint')}</span>
                </div>
                <ul className="aios-pairs">
                  {added.map((a) => (
                    <li key={a.id} className="aios-new">
                      <span className="aios-who">
                        <b>{a.name}</b>
                        {a.parent && <small>{a.parent}</small>}
                      </span>
                      <span className="aios-tag is-auto">{t('admin.aios.status.new')}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {left > 0 && (
              <section className="dept-card aios-tip">
                <p>{t('admin.aios.leftTip', { count: left })}</p>
                <AiosPageLink page={state.page} small>
                  {t('admin.aios.create')}
                </AiosPageLink>
              </section>
            )}
          </>
        )}
      </div>

      <footer className="aios-foot">
        <span>
          {entity &&
            [
              t('admin.aios.sumMatched', { count: matched }),
              left > 0 && t('admin.aios.sumLeft', { count: left }),
              added.length > 0 && t('admin.aios.sumAdded', { count: added.length }),
            ]
              .filter(Boolean)
              .join(t('admin.aios.sumJoin'))}
        </span>
        <ErrorNotice error={save.error} />
        <span className="aios-foot-buttons">
          <Button variant="quiet" onClick={onClose}>
            {t('common.back')}
          </Button>
          <Button
            disabled={!entity}
            busy={save.isPending}
            onClick={() => save.mutate(matches, { onSuccess: onClose })}
          >
            {t('admin.departments.save')}
          </Button>
        </span>
      </footer>
    </section>
  )
}
