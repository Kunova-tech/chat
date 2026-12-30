import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { copyText } from '../lib/clipboard'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { useCopiedImage } from './copiedImage'
import { EmojiText } from './EmojiImg'

/** 这一块里现在选中的字；没选、选的不在这里面是空的。表情是图片，换回表情本身 */
function selectedIn(box: HTMLElement | null): string {
  const selection = window.getSelection()
  if (!box || !selection || selection.isCollapsed || selection.rangeCount === 0) return ''
  const range = selection.getRangeAt(0)
  if (!range.intersectsNode(box)) return ''
  // 选到了外面（往下拖过了头）：只算这一块里的
  const inside = document.createRange()
  inside.selectNodeContents(box)
  if (inside.comparePoint(range.startContainer, range.startOffset) === 0) inside.setStart(range.startContainer, range.startOffset)
  if (inside.comparePoint(range.endContainer, range.endOffset) === 0) inside.setEnd(range.endContainer, range.endOffset)
  const part = inside.cloneContents()
  for (const img of part.querySelectorAll('img')) img.replaceWith(img.alt)
  return part.textContent ?? ''
}

/**
 * 「选择文字」：手机上只想复制一条消息里的几个字。聊天里长按是操作菜单、不能选字，所以把这条的字单独摊开，
 * 长按选中、拖两头的圆点定范围（系统自己的选字），点「复制」。网址在这里不是链接，不然长按出来的是链接菜单。
 */
export function SelectTextDialog({ text, onClose }: { text: string; onClose: (copied: boolean) => void }) {
  const { t } = useTranslation()
  const box = useRef<HTMLParagraphElement>(null)
  const [chosen, setChosen] = useState(false)
  const [failed, setFailed] = useState(false)
  // 手指按到「复制」上时，有的浏览器先把选中的取消了才来 click：按下的那一刻先记住
  const held = useRef('')

  useEffect(() => {
    const look = () => setChosen(selectedIn(box.current) !== '')
    document.addEventListener('selectionchange', look)
    return () => document.removeEventListener('selectionchange', look)
  }, [])

  const copy = async () => {
    const part = selectedIn(box.current) || held.current
    held.current = ''
    if (!part) return
    useCopiedImage.getState().clear()
    if (await copyText(part)) onClose(true)
    else setFailed(true)
  }

  return (
    <Dialog
      open
      title={t('chat.selectText')}
      onClose={() => onClose(false)}
      className="select-text-dialog"
      initialFocus="dialog"
      actions={
        <>
          <Button type="button" variant="quiet" onClick={() => onClose(false)}>
            {t('common.cancel')}
          </Button>
          {/* 没选字时用 aria-disabled，不用 disabled：按下去时选中的可能刚被取消，disabled 会让这一下点不到 */}
          <Button
            type="button"
            aria-disabled={!chosen}
            onPointerDown={() => {
              held.current = selectedIn(box.current)
            }}
            onClick={() => void copy()}
          >
            {t('chat.copyText')}
          </Button>
        </>
      }
    >
      <p className="select-text-hint" role="status">
        {failed ? t('chat.copyFailed') : t('chat.selectTextHint')}
      </p>
      <p ref={box} className="select-text-body" onCopy={() => useCopiedImage.getState().clear()}>
        <EmojiText text={text} />
      </p>
    </Dialog>
  )
}
