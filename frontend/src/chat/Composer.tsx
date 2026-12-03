import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { Conversation } from '../api/types'
import { SendIcon } from '../ui/icons'
import { send } from './sync'

const MAX = 4000
/** 切换会话时草稿不丢 */
const drafts = new Map<string, string>()

export function Composer({ conversation, placeholder }: { conversation: Conversation; placeholder: string }) {
  const { t } = useTranslation()
  const [text, setText] = useState(() => drafts.get(conversation.id) ?? '')
  const ref = useRef<HTMLTextAreaElement>(null)
  const body = text.trim()
  const tooLong = text.length > MAX

  // 输入框跟着内容长高，最多到一定高度后出现滚动条
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`
  }, [text])

  const update = (value: string) => {
    setText(value)
    drafts.set(conversation.id, value)
  }

  const submit = () => {
    if (!body || tooLong) return
    send(conversation.id, body)
    update('')
    window.dispatchEvent(new CustomEvent('chat:sent', { detail: conversation.id }))
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // 中文输入法选字时按回车是确认候选词，不是发送
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
      e.preventDefault()
      submit()
    }
  }

  return (
    <form
      className="composer"
      onSubmit={(e) => {
        e.preventDefault()
        submit()
      }}
    >
      <div className={`composer-box${tooLong ? ' is-invalid' : ''}`}>
        <label htmlFor="composer-input" className="visually-hidden">
          {placeholder}
        </label>
        <textarea
          id="composer-input"
          ref={ref}
          rows={1}
          value={text}
          placeholder={placeholder}
          autoFocus
          aria-describedby="composer-hint"
          aria-invalid={tooLong || undefined}
          onChange={(e) => update(e.target.value)}
          onKeyDown={onKeyDown}
        />
        <button type="submit" className="composer-send" disabled={!body || tooLong} aria-label={t('chat.send')} title={t('chat.send')}>
          <SendIcon />
        </button>
      </div>
      <p className="composer-hint" id="composer-hint">
        {text.length > MAX - 500 ? (
          <span className={tooLong ? 'composer-over' : undefined}>{t('chat.charCount', { count: text.length, max: MAX })}</span>
        ) : (
          t('chat.composerHint')
        )}
      </p>
    </form>
  )
}
