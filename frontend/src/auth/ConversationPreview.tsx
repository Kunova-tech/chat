import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Avatar } from '../ui/Avatar'

interface PreviewMessage {
  name: string
  time: string
  text: string
}

/**
 * 登录页唯一的动态元素：三条消息依次出现一次，之后只剩「正在输入」。
 * 系统设置减少动态效果时直接全部显示。
 */
/** 对话动画每次打开网站只播一次，在登录类页面之间切换时直接显示 */
let played = false

export function ConversationPreview() {
  const [animate] = useState(() => !played)
  useEffect(() => {
    played = true
  }, [])
  const { t } = useTranslation()
  const messages = t('preview.messages', { returnObjects: true }) as PreviewMessage[]
  const typingName = messages[0]?.name ?? ''
  return (
    <figure className={`preview${animate ? '' : ' preview-static'}`} aria-label={t('preview.label')}>
      <ol className="preview-list">
        {messages.map((m, i) => (
          <li key={m.name + i} className={`preview-msg${i === 2 ? ' preview-msg-self' : ''}`} style={{ '--i': i } as React.CSSProperties}>
            <Avatar name={m.name} size={34} />
            <div className="preview-bubble">
              <p className="preview-meta">
                <span className="preview-name">{m.name}</span>
                <time className="preview-time">{m.time}</time>
              </p>
              <p className="preview-text">{m.text}</p>
            </div>
          </li>
        ))}
      </ol>
      <p className="preview-typing" style={{ '--i': messages.length } as React.CSSProperties}>
        <span className="typing-dots" aria-hidden="true">
          <span />
          <span />
          <span />
        </span>
        {t('preview.typing', { name: typingName })}
      </p>
    </figure>
  )
}
