import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { deleteDepartment, moveToDepartment, useAdminAction, type DepartmentRow, type Employee } from '../api/admin'
import type { AiosState } from '../api/aios'
import { formatListTime } from '../lib/format'
import { departmentLabel } from '../profile/details'
import { Button } from '../ui/Button'
import { ErrorNotice } from '../ui/ErrorNotice'
import { ArrowUpRightIcon, CheckIcon, LinkIcon } from '../ui/icons'
import { SelectMenu } from '../ui/SelectMenu'

/* 「部门」页里和 AIOS 有关的小零件（ADR-0042）：连着没有的一条、去 AIOS 的按钮、AIOS 已经删了的部门 */

/** 打开 AIOS 的组织架构页（新的一页）。没有地址就不画 */
export function AiosPageLink({ page, small, children }: { page: string | null | undefined; small?: boolean; children: ReactNode }) {
  if (!page) return null
  return (
    <a className={`btn btn-quiet${small ? ' btn-small' : ''} aios-link`} href={page} target="_blank" rel="noopener noreferrer">
      {children}
      <ArrowUpRightIcon width={15} height={15} aria-hidden="true" />
    </a>
  )
}

/** 名单上面的一条：没连时「连接 AIOS」，连着时写几点更新的；拿不到名单时变成提醒，写明原因 */
export function AiosStrip({ state, onPair }: { state: AiosState | undefined; onPair: () => void }) {
  const { t, i18n } = useTranslation()
  if (!state || (!state.link && !state.canManage)) return null
  const link = state.link
  const time = link ? formatListTime(link.lastOkAt, i18n.language, t('chat.yesterday')) : ''
  return (
    <div className={`aios-strip${link ? (link.problem ? ' is-warn' : ' is-on') : ''}`} role={link?.problem ? 'status' : undefined}>
      {link && !link.problem ? <CheckIcon width={15} height={15} aria-hidden="true" /> : <LinkIcon width={15} height={15} aria-hidden="true" />}
      <span className="aios-strip-text">
        {!link ? t('admin.aios.off') : t(link.problem ? 'admin.aios.stale' : 'admin.aios.on', { time })}
        {link?.problem && <small>{t(`errors.aios_${link.problem}`)}</small>}
      </span>
      {state.canManage && (
        <Button variant="quiet" size="small" onClick={onPair}>
          {t(link ? 'admin.aios.table' : 'admin.aios.connect')}
        </Button>
      )}
    </div>
  )
}

/** AIOS 已经删了、这里还有人的部门：选一个部门把人都移过去，这个部门就收起来 */
export function GoneDepartment({
  department: d,
  departments,
  members,
}: {
  department: DepartmentRow
  departments: DepartmentRow[]
  members: Employee[]
}) {
  const { t, i18n } = useTranslation()
  const lang = i18n.language
  const [to, setTo] = useState('')
  const move = useAdminAction(async (target: string) => {
    if (members.length > 0) await moveToDepartment(target, members.map((e) => e.id))
    // 没删掉也没关系：里面没人了，服务器一分钟内自己会收
    await deleteDepartment(d.id).catch(() => undefined)
  })
  const options = departments
    .filter((x) => x.id !== d.id && !x.aiosGone)
    .map((x) => ({ value: x.id, label: departmentLabel(x, lang) }))
    .sort((a, b) => a.label.localeCompare(b.label, lang))
  return (
    <section className="dept-card aios-gone" aria-labelledby="aios-gone">
      <h3 id="aios-gone">{t('admin.aios.goneTitle')}</h3>
      <p>{members.length > 0 ? t('admin.aios.goneText', { count: members.length }) : t('admin.aios.goneEmpty')}</p>
      {members.length > 0 && options.length > 0 && (
        <div className="aios-move">
          <span>{t('admin.aios.moveAll')}</span>
          <SelectMenu
            value={to}
            label={t('admin.aios.moveAll')}
            options={[{ value: '', label: t('admin.aios.movePick') }, ...options]}
            onChange={setTo}
            disabled={move.isPending}
          />
          <Button size="small" disabled={!to} busy={move.isPending} onClick={() => move.mutate(to)}>
            {t('admin.aios.moveSubmit')}
          </Button>
        </div>
      )}
      <ErrorNotice error={move.error} />
    </section>
  )
}
