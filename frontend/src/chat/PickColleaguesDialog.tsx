import { useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { statusOf, usePresence } from '../api/conversations'
import { useColleagues } from '../api/users'
import type { Person } from '../api/types'
import { Avatar } from '../ui/Avatar'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import { CheckIcon } from '../ui/icons'
import { PeopleChipField } from './PeopleChipField'
import { presenceDotClass } from './presence'
import { MOBILE, useMediaQuery } from './useMediaQuery'

interface Props {
  open: boolean
  /** 标题；可以随选的人变（新聊天选到 2 人起变成「新建群组」） */
  title: string | ((picked: Person[]) => string)
  /** 标题下面的一句说明；没有就不显示 */
  lead?: string | ((picked: Person[]) => string | undefined)
  /** 最多选几个人 */
  max: number
  /** 至少选几个人才能提交，默认 1 */
  min?: number
  /** 一打开就已经选好的人（从资料卡「建群聊」进来时是那个同事） */
  initial?: Person[]
  /** 已经在里面的人，不让再选 */
  exclude?: ReadonlySet<string>
  submitLabel: (count: number) => string
  /** 底部左边的一行小字（比如「已选 4 人，加上你共 5 人」）；没选人时不显示 */
  summary?: (count: number) => string
  /** 搜索框上面再放的东西（新建群组的群头像和群名），拿到已经选的人（群名没填时用他们的名字） */
  header?: (picked: Person[]) => ReactNode
  /** 名单下面再放的东西（新聊天的群名，2026-12 改版草图放在底部） */
  footer?: (picked: Person[]) => ReactNode
  /** 名单上面有「全选 / 全不选」（建群、往群里加人时用）；名单也多拉一些，最多 50 个，和建群上限一样 */
  selectAll?: boolean
  /** 除了人数够，还要满足这个才能提交，默认 true */
  ready?: boolean
  busy: boolean
  error: unknown
  /** 选好了；成功以后由调用的地方关掉弹窗 */
  onSubmit: (userIds: string[], picked: Person[]) => void
  onClose: () => void
}

/**
 * 从全公司的在职同事里选人（按名字或邮箱搜，邮箱用来分清同名的人）。
 * 选上的人变成搜索框里的小标签（像 Teams、邮件的收件人），框里空着时按退格去掉最后一个。
 * 新聊天（私聊、建群）、往小群里加人都用它
 */
export function PickColleaguesDialog(props: Props) {
  const { open, title, lead, max, min = 1, initial, exclude, submitLabel, summary, header, footer, selectAll = false, ready = true, busy, error, onSubmit, onClose } =
    props
  const { t } = useTranslation()
  const inputRef = useRef<HTMLInputElement>(null)
  // 手机上一打开不进输入状态（不弹键盘、不挡住名单），想搜再点搜索框；电脑上照旧直接能打字
  const phone = useMediaQuery(MOBILE)
  const focusSearch = () => {
    if (!phone) inputRef.current?.focus()
  }
  const presence = usePresence().data
  const [query, setQuery] = useState('')
  // 选中的人记下整条资料：换了搜索词他不在列表里了，框里还能显示他
  const [picked, setPicked] = useState<Person[]>(() => initial ?? [])
  // 已经在里面的人在这里才筛掉，所以多要几个：前 20 个都是已有成员时，后面的人也找得到（最多 50）
  // 能全选时一次拉满 50 个（服务器最多给 50），「全选」才是名单上的所有人
  const colleagues = useColleagues(query, open, selectAll ? 50 : Math.min(50, 20 + (exclude?.size ?? 0)))
  const candidates = (colleagues.data ?? []).filter((p) => !exclude?.has(p.id))
  const allPicked = candidates.length > 0 && candidates.every((c) => picked.some((p) => p.id === c.id))

  // 全选：把名单上还没选的人加进来（不超过上限）；都选了就是全不选，去掉名单上的人
  const toggleAll = () => {
    setPicked((list) => {
      if (allPicked) return list.filter((p) => !candidates.some((c) => c.id === p.id))
      const more = candidates.filter((c) => !list.some((p) => p.id === c.id))
      return [...list, ...more].slice(0, Math.max(max, list.length))
    })
    focusSearch()
  }

  const shownLead = typeof lead === 'function' ? lead(picked) : lead
  const shownSummary = summary && picked.length > 0 ? summary(picked.length) : ''

  const close = () => {
    setQuery('')
    setPicked([])
    onClose()
  }

  const toggle = (person: Person) =>
    setPicked((list) =>
      list.some((p) => p.id === person.id)
        ? list.filter((p) => p.id !== person.id)
        : list.length >= max
          ? list
          : [...list, person],
    )

  // 点了名单里的人：清掉搜索词，接着搜下一个
  const pick = (person: Person) => {
    toggle(person)
    if (query) setQuery('')
    focusSearch()
  }

  return (
    <Dialog
      open={open}
      title={typeof title === 'function' ? title(picked) : title}
      className="pick-dialog"
      initialFocus={phone ? 'dialog' : undefined}
      onClose={close}
      actions={
        <>
          {shownSummary && (
            <span className="dialog-action-start pick-summary" role="status">
              {shownSummary}
            </span>
          )}
          <Button variant="quiet" onClick={close}>
            {t('common.cancel')}
          </Button>
          <Button onClick={() => onSubmit(picked.map((p) => p.id), picked)} disabled={picked.length < min || !ready} busy={busy}>
            {submitLabel(picked.length)}
          </Button>
        </>
      }
    >
      {shownLead && <p className="dialog-text">{shownLead}</p>}
      {header?.(picked)}
      <PeopleChipField
        label={t('chat.searchColleagues')}
        placeholder={t('chat.searchColleaguesPlaceholder')}
        query={query}
        onQuery={setQuery}
        picked={picked.map((p) => ({ id: p.id, name: p.displayName }))}
        onUnpick={(id) => setPicked((list) => list.filter((p) => p.id !== id))}
        inputRef={inputRef}
        autoFocus={!phone}
      />
      {picked.length >= max && (
        <p className="dialog-text pick-note" role="status">
          {t('chat.pickMax', { count: max })}
        </p>
      )}
      {candidates.length === 0 && colleagues.isSuccess && <p className="dialog-text pick-note">{t('chat.noColleagues')}</p>}
      {selectAll && candidates.length > 1 && (
        <div className="pick-list-head">
          <span>{t('chat.colleagueCount', { count: candidates.length })}</span>
          <button type="button" className="link-button" onClick={toggleAll}>
            {allPicked ? t('chat.selectNone') : t('chat.selectAll')}
          </button>
        </div>
      )}
      <ul className="pick-list" aria-label={t('chat.colleagueResults')}>
        {candidates.map((p) => {
          const selected = picked.some((x) => x.id === p.id)
          return (
            <li key={p.id}>
              <button
                type="button"
                className={`pick-row pick-person pick-compact${selected ? ' is-picked' : ''}`}
                aria-pressed={selected}
                onClick={() => pick(p)}
              >
                {/* 头像角上的状态，和聊天列表、群成员名单一样（在线、忙碌、请勿打扰……） */}
                <span className="convo-avatar">
                  <Avatar name={p.displayName} seed={p.id} size={34} src={p.avatarUrl} />
                  <span className={presenceDotClass(statusOf(presence, p.id))} aria-hidden="true" />
                </span>
                {/* 两行：名字，下面是邮箱（分清同名的人）。部门不放：两列时挤不下，名单只是用来选人 */}
                <span className="pick-lines" title={`${p.displayName} ${p.email}`}>
                  <span className="pick-line name-clip">
                    <span className="pick-name">{p.displayName}</span>
                  </span>
                  <span className="pick-meta name-clip">{p.email}</span>
                </span>
                <span className="pick-check" aria-hidden="true">
                  {selected && <CheckIcon width={14} height={14} />}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
      {footer?.(picked)}
      <ErrorNotice error={colleagues.error ?? error} />
    </Dialog>
  )
}
