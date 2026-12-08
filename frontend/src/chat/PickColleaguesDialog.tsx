import { useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useColleagues } from '../api/users'
import type { Person } from '../api/types'
import { Avatar } from '../ui/Avatar'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import { CheckIcon, CloseIcon } from '../ui/icons'

interface Props {
  open: boolean
  title: string
  /** 标题下面的一句说明；没有就不显示 */
  lead?: string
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
  /** 除了人数够，还要满足这个才能提交，默认 true */
  ready?: boolean
  /** 说明下面的一个小链接（新聊天里的「新建群组」） */
  aside?: ReactNode
  busy: boolean
  error: unknown
  /** 选好了；成功以后由调用的地方关掉弹窗 */
  onSubmit: (userIds: string[], picked: Person[]) => void
  onClose: () => void
}

/**
 * 从全公司的在职同事里选人（按名字或邮箱搜，邮箱用来分清同名的人）。
 * 选上的人变成搜索框里的小标签（像 Teams、邮件的收件人），框里空着时按退格去掉最后一个。
 * 开私聊、建小群、新建群组、往小群里加人都用它
 */
export function PickColleaguesDialog(props: Props) {
  const { open, title, lead, max, min = 1, initial, exclude, submitLabel, summary, header, ready = true, aside, busy, error, onSubmit, onClose } =
    props
  const { t } = useTranslation()
  const inputId = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  // 选中的人记下整条资料：换了搜索词他不在列表里了，框里还能显示他
  const [picked, setPicked] = useState<Person[]>(() => initial ?? [])
  // 已经在里面的人在这里才筛掉，所以多要几个：前 20 个都是已有成员时，后面的人也找得到（最多 50）
  const colleagues = useColleagues(query, open, Math.min(50, 20 + (exclude?.size ?? 0)))
  const candidates = (colleagues.data ?? []).filter((p) => !exclude?.has(p.id))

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
    inputRef.current?.focus()
  }

  return (
    <Dialog
      open={open}
      title={title}
      onClose={close}
      actions={
        <>
          {summary && picked.length > 0 && (
            <span className="dialog-action-start pick-summary" role="status">
              {summary(picked.length)}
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
      {lead && <p className="dialog-text">{lead}</p>}
      {aside}
      {header?.(picked)}
      <label className="visually-hidden" htmlFor={inputId}>
        {t('chat.searchColleagues')}
      </label>
      {/* 点框里空白的地方也是去打字 */}
      <div className="pick-field" onClick={() => inputRef.current?.focus()}>
        {picked.length > 0 && (
          <ul className="pick-field-chips" aria-label={t('chat.pickedCount', { count: picked.length })}>
            {picked.map((p) => (
              <li key={p.id} className="pick-chip">
                <span className="name-clip" title={p.displayName}>
                  {p.displayName}
                </span>
                <button
                  type="button"
                  className="icon-button icon-button-small"
                  aria-label={t('chat.unpick', { name: p.displayName })}
                  onClick={(e) => {
                    e.stopPropagation()
                    toggle(p)
                    inputRef.current?.focus()
                  }}
                >
                  <CloseIcon width={12} height={12} />
                </button>
              </li>
            ))}
          </ul>
        )}
        <input
          ref={inputRef}
          id={inputId}
          className="pick-field-input"
          type="search"
          value={query}
          autoFocus
          maxLength={100}
          placeholder={t('chat.searchColleaguesPlaceholder')}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            // 框里没字时按退格，去掉最后选的那个人
            if (e.key === 'Backspace' && !query && picked.length > 0) setPicked((list) => list.slice(0, -1))
          }}
        />
      </div>
      {picked.length >= max && (
        <p className="dialog-text pick-note" role="status">
          {t('chat.pickMax', { count: max })}
        </p>
      )}
      {candidates.length === 0 && colleagues.isSuccess && <p className="dialog-text pick-note">{t('chat.noColleagues')}</p>}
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
                <Avatar name={p.displayName} seed={p.id} size={28} src={p.avatarUrl} />
                <span className="pick-line name-clip" title={`${p.displayName} ${p.email}`}>
                  <span className="pick-name">{p.displayName}</span>
                  <span className="pick-meta">{p.email}</span>
                </span>
                <span className="pick-check" aria-hidden="true">
                  {selected && <CheckIcon width={14} height={14} />}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
      <ErrorNotice error={colleagues.error ?? error} />
    </Dialog>
  )
}
