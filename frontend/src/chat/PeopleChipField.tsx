import { useId, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { CloseIcon } from '../ui/icons'

interface Props {
  /** 搜索框的名字（读屏念的、测试按它找） */
  label: string
  /** 名字显示在框上面（团队、频道选人）；不给就只给读屏，框里靠占位字说明（新聊天） */
  showLabel?: boolean
  placeholder?: string
  query: string
  onQuery: (query: string) => void
  /** 已经选上的人，按选的先后排 */
  picked: readonly { id: string; name: string }[]
  /** 去掉一个人：点小标签上的 ×，或者框里没字时按退格（去掉最后一个） */
  onUnpick: (id: string) => void
  inputRef: RefObject<HTMLInputElement | null>
  autoFocus?: boolean
}

/**
 * 选人的搜索框：选上的人变成框里的小标签（像 Teams、邮件的收件人），排满了换行，后面接着打字。
 * 点 × 或者框里空着时按退格去掉人，焦点一直留在框里。新聊天、建群、团队和频道选人都用它
 */
export function PeopleChipField(props: Props) {
  const { label, showLabel = false, placeholder, query, onQuery, picked, onUnpick, inputRef, autoFocus } = props
  const { t } = useTranslation()
  const inputId = useId()

  const labelEl = (
    <label className={showLabel ? 'field-label' : 'visually-hidden'} htmlFor={inputId}>
      {label}
    </label>
  )
  const field = (
    // 点框里空白的地方也是去打字
    <div className="pick-field" onClick={() => inputRef.current?.focus()}>
      {picked.length > 0 && (
        <ul className="pick-field-chips" aria-label={t('chat.pickedCount', { count: picked.length })}>
          {picked.map((p) => (
            <li key={p.id} className="pick-chip">
              <span className="name-clip" title={p.name}>
                {p.name}
              </span>
              <button
                type="button"
                className="icon-button icon-button-small"
                aria-label={t('chat.unpick', { name: p.name })}
                onClick={(e) => {
                  e.stopPropagation()
                  onUnpick(p.id)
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
        autoFocus={autoFocus}
        maxLength={100}
        placeholder={placeholder}
        onChange={(e) => onQuery(e.target.value)}
        onKeyDown={(e) => {
          // 框里没字时按退格，去掉最后选的那个人
          if (e.key === 'Backspace' && !query && picked.length > 0) onUnpick(picked[picked.length - 1].id)
        }}
      />
    </div>
  )

  // 看得见的名字和框排成一组（和别的输入框一样）；只给读屏时不多套一层，弹窗里的排版不变
  if (showLabel) {
    return (
      <div className="field">
        {labelEl}
        {field}
      </div>
    )
  }
  return (
    <>
      {labelEl}
      {field}
    </>
  )
}
