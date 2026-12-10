import { useTranslation } from 'react-i18next'
import { useMe } from '../api/account'
import { displayName, type MemberMap } from './names'
import { useTypingIn } from './typing'

/**
 * 输入框上方的「吴桐 正在输入…」：浮在消息列表最下面，不占地方，出现、消失时消息不会跳。
 * 私聊写名字；小群、频道两个人写两个名字，更多写「几个人」
 */
export function TypingLine({ conversationId, members }: { conversationId: string; members: MemberMap }) {
  const { t } = useTranslation()
  const me = useMe().data!
  const typing = useTypingIn(conversationId, me.id)
  const names = typing.map((id) => displayName(members, id, t))
  const text =
    names.length === 0
      ? ''
      : names.length === 1
        ? t('chat.typingOne', { name: names[0] })
        : names.length === 2
          ? t('chat.typingTwo', { a: names[0], b: names[1] })
          : t('chat.typingMany')
  return (
    <div className="typing-line" role="status" aria-live="polite">
      {text && (
        <span className="typing-line-pill">
          <span className="typing-dots" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
          {text}
        </span>
      )}
    </div>
  )
}
