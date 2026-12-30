import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { ApiError } from '../api/client'
import { conversationKey, markUnread, pinMessage, unpinMessage, usePinnedMessages, useReads } from '../api/conversations'
import type { ConversationType, Message } from '../api/types'
import { driveKey, saveToMyFiles } from '../api/drive'
import { fileUrl } from '../api/files'
import { addFavorite, refreshStickers, saveSticker } from '../api/stickers'
import { copyText } from '../lib/clipboard'
import { canDownload, downloadable, downloadAttachments } from '../lib/download'
import { mainlyMouse, usingPointer } from '../lib/pointer'
import { canCopyImage, copyImageFrom } from '../snip/imageClipboard'
import { copyPicture } from './imageMenu'
import { errorMessage } from '../lib/errors'
import { passed } from '../lib/serverClock'
import { CirclePlusIcon, CopyIcon, DownloadIcon, EyeIcon, EyeOffIcon, FolderIcon, ForwardIcon, ListChecksIcon, MoreIcon, PencilIcon, PinIcon, PinOffIcon, ReplyIcon, StarIcon, TextSelectIcon, TrashIcon } from '../ui/icons'
import { ConvoMenu, type ConvoMenuItem } from './ConvoMenu'
import { Emoji, EmojiText } from './EmojiImg'
import { EmojiPanel } from './EmojiPanel'
import { ForwardDialog } from './ForwardDialog'
import { ReactionBar } from './ReactionBar'
import { editedTime } from './messageFormat'
import { plainText } from './inlineImages'
import { startReply } from './replyDraft'
import { SelectTextDialog } from './SelectTextDialog'
import { prepareSticker } from './stickerImage'
import { stickerError, stickerLabel } from './stickerText'
import { useQuickRow } from './quickEmoji'
import { holdUnread, isUnreadHeld, releaseUnread } from './unreadHold'
import { startSelecting } from './messageSelection'
import { useCopiedImage } from './copiedImage'
import { useMobileShell } from '../app/mobile/useMobileShell'
import type { MemberMap } from './names'
import { ReadByDialog } from './ReadByDialog'
import { readByFor, type Receipt } from './readReceipts'
import { forgetReads } from './reportRead'

interface Props {
  message: Message
  /** 我的 id：我点过的表情才显示成按下的 */
  meId: string
  mine: boolean
  /** 公告模式下的成员不能发消息，也就不给「回复」 */
  canReply: boolean
  /** 手机宽度：点一下、长按气泡弹出操作层（sheet） */
  phone: boolean
  /** 操作层对着哪块气泡；tapped 是点一下打开的（不是长按）；all 是一打开就摊开全部表情 */
  sheet: { anchor: HTMLElement; tapped: boolean; all?: boolean } | null
  onSheetClose: () => void
  /** 手机上双击弹出的一条表情（没有菜单）：双击的是哪块气泡、点在它顶边往下多少 */
  bar?: { anchor: HTMLElement; tapY: number } | null
  onBarClose?: () => void
  /** 点了那条表情最右的「＋」 */
  onBarMore?: () => void
  onReact: (emoji: string) => void
  onEdit: () => void
  /** 「删除」：弹窗里选为所有人撤回（还能撤回时）或只对我删除 */
  onDelete: () => void
  /** 打开编辑记录（手机面板顶部「编辑于 …」那行） */
  onHistory: () => void
  /** 电脑上右键这条：在这个位置弹出同样的菜单；没右键是 null */
  contextAt?: { x: number; y: number } | null
  onContextClose?: () => void
  /** 右键（长按）按在哪张图上：「复制图片」复制它；没有就复制第一张 */
  imageId?: string | null
  /** 「我的笔记」只有自己，没有「已读 n/m」 */
  conversationType: ConversationType
  /** 「已读 n/m」点开的名单要名字和头像 */
  members: MemberMap
  /**
   * 悬停工具栏挂不挂上。消息列表里只给鼠标在上面、键盘聚焦到、点过的那一条（MessageItem 管），
   * 不然几千条消息每条都带一整套按钮，页面元素多了好几倍，打字、滚动都慢（docs/perf）。
   * 自己的表情面板、「更多」菜单开着时不管它，一直挂着。不传就是一直挂着（手机宽度是不挂）
   */
  toolbar?: boolean
  /** 从菜单打开的弹窗（删除、编辑记录，画在外面）开着 */
  dialogOpen?: boolean
}

/**
 * 一条消息的操作：鼠标移上去出现的工具栏（常用表情、加表情、更多）加「更多」文字菜单、右键菜单（窗口拉窄了也有），
 * 手机上是点一下、长按弹出的操作层（同样的表情和菜单）。菜单项在 useActionItems 里按情况排好，几处共用。
 */
export function MessageActions(props: Props) {
  const { message: m, meId, phone, sheet, onSheetClose, contextAt } = props
  const { t, i18n } = useTranslation()
  const [picker, setPicker] = useState(false)
  // 右键菜单里点「+」：菜单关掉，完整表情面板开在那个「+」的位置
  const [pickerAt, setPickerAt] = useState<DOMRect | null>(null)
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null)
  const [note, setNote] = useState('')
  const [forwarding, setForwarding] = useState(false)
  // 手机上「选择文字」：只复制这条里的几个字
  const [selectingText, setSelectingText] = useState(false)
  // 「已读 n/m」点开的名单：点的那一刻谁读了（之后再有人读，关了重新点开）
  const [readBy, setReadBy] = useState<Receipt | null>(null)
  const plus = useRef<HTMLButtonElement>(null)
  const more = useRef<HTMLButtonElement>(null)
  const entry = useRef<HTMLButtonElement>(null)

  // 「已复制」几秒后自己消失（「正在复制…」一直留到复制好）
  useEffect(() => {
    if (!note || note === t('chat.copyingImage')) return
    const id = window.setTimeout(() => setNote(''), 2500)
    return () => window.clearTimeout(id)
  }, [note, t])

  // 弹窗开着时工具栏已经收了，关掉以后焦点没处可回：用键盘的人放回这一条的入口上，接着往下走
  const dialogOpen = !!props.dialogOpen || forwarding || selectingText || readBy !== null
  const wasOpen = useRef(false)
  useEffect(() => {
    const closed = wasOpen.current && !dialogOpen
    wasOpen.current = dialogOpen
    if (!closed || usingPointer()) return
    // 弹窗这时候可能还没真的关上（关上之前外面都点不到、也放不了焦点）
    const id = window.setTimeout(() => {
      if (document.activeElement === document.body) entry.current?.focus()
    })
    return () => window.clearTimeout(id)
  }, [dialogOpen])

  const items = useActionItems(props, setNote, () => setForwarding(true), setReadBy, () => setSelectingText(true))
  const toolbar = (props.toolbar ?? !phone) || picker || menuAt !== null
  // 那一排表情开着的时候不重排，收起来再打开才是新的顺序
  const quick = useQuickRow(toolbar || !!contextAt || !!sheet || !!props.bar, m, meId)
  const mineReacted = (emoji: string) => m.reactions.some((r) => r.emoji === emoji && r.userIds.includes(meId))

  const closePicker = useCallback((restoreFocus: boolean) => {
    setPicker(false)
    if (restoreFocus) plus.current?.focus()
  }, [])

  return (
    <>
      {/* 工具栏不常挂的时候（消息列表里），给键盘留一个看不见的入口：Tab 到这里工具栏就挂上、亮出来，
          再按 Tab 或回车进工具栏。鼠标点不到它，不抢输入框的焦点 */}
      {(!phone || mainlyMouse()) && props.toolbar !== undefined && (
        <button
          ref={entry}
          type="button"
          className="visually-hidden"
          aria-label={t('chat.messageActions')}
          onClick={(e) => e.currentTarget.parentElement?.querySelector<HTMLButtonElement>('.msg-tools button')?.focus()}
        />
      )}
      {toolbar && (
        // 外面这层和气泡一样宽，只管把工具栏摆在气泡角上（见 chat.css 的 .msg-tools-anchor）
        <div className="msg-tools-anchor">
          <div className="msg-tools" role="toolbar" aria-label={t('chat.messageActions')}>
            {quick.map((emoji) => (
              <button
                key={emoji}
                type="button"
                className="msg-tool msg-tool-emoji"
                aria-label={emoji}
                aria-pressed={mineReacted(emoji)}
                onClick={() => props.onReact(emoji)}
              >
                <Emoji emoji={emoji} />
              </button>
            ))}
            <div className="msg-tool-wrap">
              <button
                ref={plus}
                type="button"
                className="msg-tool"
                aria-label={t('chat.react')}
                title={t('chat.react')}
                aria-expanded={picker}
                onClick={() => setPicker((v) => !v)}
              >
                <CirclePlusIcon />
              </button>
              {picker && (
                <EmojiPicker
                  anchor={plus}
                  mine={props.mine}
                  isPressed={mineReacted}
                  onPick={(emoji) => {
                    closePicker(true)
                    props.onReact(emoji)
                  }}
                  onClose={closePicker}
                />
              )}
            </div>
            {/* 回复放在外面（像 Teams），一点就在输入框上方引用这条，不用再进「更多」 */}
            {props.canReply && (
              <>
                <span className="msg-tool-sep" aria-hidden="true" />
                <button
                  type="button"
                  className="msg-tool"
                  aria-label={t('chat.reply')}
                  title={t('chat.reply')}
                  onClick={() => {
                    setPicker(false)
                    startReply(m)
                  }}
                >
                  <ReplyIcon />
                </button>
              </>
            )}
            <button
              ref={more}
              type="button"
              className="msg-tool"
              aria-label={t('chat.moreActions')}
              title={t('chat.moreActions')}
              aria-haspopup="menu"
              aria-expanded={menuAt !== null}
              onClick={(e) => {
                const box = e.currentTarget.getBoundingClientRect()
                setPicker(false)
                setMenuAt((open) => (open ? null : { x: box.left, y: box.bottom + 4 }))
              }}
            >
              <MoreIcon />
            </button>
          </div>
        </div>
      )}
      {menuAt && (
        <ConvoMenu
          x={menuAt.x}
          y={menuAt.y}
          label={t('chat.messageActions')}
          items={items}
          onClose={(restoreFocus) => {
            setMenuAt(null)
            if (restoreFocus) more.current?.focus()
          }}
        />
      )}
      {/* 右键菜单最上面一排常用表情（像 Teams）：长消息不用滚回顶上找工具栏，在哪里右键就在哪里点表情 */}
      {contextAt && !menuAt && (
        <ConvoMenu
          x={contextAt.x}
          y={contextAt.y}
          label={t('chat.messageActions')}
          items={items}
          header={
            <div className="convo-menu-emoji" role="group" aria-label={t('chat.react')}>
              {quick.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  aria-label={emoji}
                  aria-pressed={mineReacted(emoji)}
                  onClick={() => {
                    props.onContextClose?.()
                    props.onReact(emoji)
                  }}
                >
                  <Emoji emoji={emoji} />
                </button>
              ))}
              <button
                type="button"
                aria-label={t('chat.react')}
                title={t('chat.react')}
                onClick={(e) => {
                  setPickerAt(e.currentTarget.getBoundingClientRect())
                  props.onContextClose?.()
                }}
              >
                <CirclePlusIcon />
              </button>
            </div>
          }
          onClose={() => props.onContextClose?.()}
        />
      )}
      {pickerAt && (
        <EmojiPicker
          at={pickerAt}
          mine={props.mine}
          isPressed={mineReacted}
          onPick={(emoji) => {
            setPickerAt(null)
            props.onReact(emoji)
          }}
          onClose={() => setPickerAt(null)}
        />
      )}
      {phone && props.bar && props.onBarClose && props.onBarMore && (
        <ReactionBar
          anchor={props.bar.anchor}
          tapY={props.bar.tapY}
          mine={props.mine}
          quick={quick}
          isPressed={mineReacted}
          onReact={props.onReact}
          onMore={props.onBarMore}
          onClose={props.onBarClose}
        />
      )}
      {phone && sheet && (
        <ActionSheet
          anchor={sheet.anchor}
          tapped={sheet.tapped}
          startAll={sheet.all ?? false}
          mine={props.mine}
          title={t('chat.messageActions')}
          preview={m.sticker ? stickerLabel(m.sticker, t) : m.body || m.attachments.map((a) => a.fileName).join('、')}
          edited={m.editedAt ? t('chat.editedAt', { time: editedTime(m.editedAt, i18n.language) }) : null}
          onHistory={props.onHistory}
          items={items}
          quick={quick}
          isPressed={mineReacted}
          onReact={props.onReact}
          onClose={onSheetClose}
        />
      )}
      {forwarding && (
        <ForwardDialog
          messages={[m]}
          onClose={(count) => {
            setForwarding(false)
            if (count > 0) setNote(t('chat.forwarded', { count }))
          }}
        />
      )}
      {selectingText && (
        // 这一行会拦掉手指长按的系统菜单，而这个弹窗就是要用系统的长按选字：不传上去
        <div onContextMenu={(e) => e.stopPropagation()}>
          <SelectTextDialog
            text={plainText(m.body, '\n')}
            onClose={(copied) => {
              setSelectingText(false)
              if (copied) setNote(t('chat.copied'))
            }}
          />
        </div>
      )}
      {readBy && <ReadByDialog open onClose={() => setReadBy(null)} receipt={readBy} members={props.members} />}
      {/* 一直在页面里（里面的字才会被读屏软件念出来）；绝对定位，不占消息的位置 */}
      <span className="msg-note" role="status">
        {note}
      </span>
    </>
  )
}

/**
 * 「更多」菜单和手机面板里的文字项，按情况排好：回复、复制、转发、置顶 / 取消置顶、标为未读、编辑、撤回。
 * 只有普通消息会走到这里（系统消息、通话记录、撤回的消息不是气泡，没有菜单），所以转发、置顶、标为未读不用再判断消息种类。
 */
function useActionItems(
  props: Props,
  setNote: (text: string) => void,
  openForward: () => void,
  openReadBy: (receipt: Receipt) => void,
  openSelectText: () => void,
): ConvoMenuItem[] {
  const { t } = useTranslation()
  const client = useQueryClient()
  const mobile = useMobileShell()
  const { message: m, mine, canReply, onEdit, onDelete, conversationType } = props
  // 和消息列表共用一份缓存（打开会话时已经拉过），这里不会多发请求
  const reads = useReads(m.conversationId).data
  // 只读缓存里的置顶（横幅负责拉）：这条已经置顶就给「取消置顶」；满 3 条时点置顶只给提示
  const pins = usePinnedMessages(m.conversationId, false)
  const pinned = pins.some((p) => p.messageId === m.id)

  const togglePin = async () => {
    if (!pinned && pins.length >= 3) return setNote(t('chat.pinLimit'))
    try {
      await (pinned ? unpinMessage(m.id) : pinMessage(m.id))
      void client.invalidateQueries({ queryKey: conversationKey(m.conversationId) })
    } catch (e) {
      setNote(e instanceof ApiError && e.code === 'too_many_pins' ? t('chat.pinLimit') : errorMessage(e, t))
    }
  }

  const markAsUnread = async () => {
    // 先拦住自动已读再发请求：服务器的 read.updated 比响应先到时，也不会被马上读回去
    const wasHeld = isUnreadHeld(m.conversationId)
    holdUnread(m.conversationId)
    forgetReads(m.conversationId)
    try {
      await markUnread(m.conversationId, m.id)
      setNote(t('chat.markedUnread'))
    } catch (e) {
      if (!wasHeld) releaseUnread(m.conversationId)
      setNote(errorMessage(e, t))
    }
  }

  /** 一个一个存；空间不够等存不下时停下来，说存了几个 */
  const saveFiles = async (ids: string[]) => {
    let done = 0
    try {
      for (const id of ids) {
        await saveToMyFiles(id)
        done++
      }
      setNote(t('drive.savedToDrive'))
    } catch (e) {
      const reason = errorMessage(e, t)
      setNote(done > 0 ? t('drive.savedSome', { done, left: ids.length - done, reason }) : reason)
    }
    if (done > 0) void client.invalidateQueries({ queryKey: driveKey })
  }

  const items: ConvoMenuItem[] = []
  if (canReply) items.push({ key: 'reply', label: t('chat.reply'), icon: <ReplyIcon />, onSelect: () => startReply(m) })
  if (m.body !== '') {
    items.push({
      key: 'copy',
      label: t('chat.copyText'),
      icon: <CopyIcon />,
      onSelect: () => {
        // 复制了字：剪贴板里已经不是刚才那张图，输入框上方不再给「粘贴图片」
        useCopiedImage.getState().clear()
        void copyText(plainText(m.body, '\n')).then((ok) => setNote(ok ? t('chat.copied') : t('chat.copyFailed')))
      },
    })
    // 手机上聊天里不能长按选字，只要几个字的从这里选。鼠标的菜单里不放：本来就能拖着选
    if (props.sheet) {
      items.push({ key: 'selectText', label: t('chat.selectText'), icon: <TextSelectIcon />, onSelect: openSelectText })
    }
  }
  // 图片消息：复制图片。剪贴板一次只能放一张：复制右键（长按）的那张，从工具栏「更多」打开时复制第一张。
  // 局域网 IP 这类不是 https 的地址浏览器不让写图片，点了给提示
  const isPicture = (a: Message['attachments'][number]) => a.image && !a.durationMs
  const picture = m.attachments.find((a) => a.id === props.imageId && isPicture(a)) ?? m.attachments.find(isPicture)
  if (picture) {
    items.push({
      key: 'copyImage',
      label: t('chat.copyImage'),
      icon: <CopyIcon />,
      onSelect: () => {
        // 手机上输入框长按不给粘贴图片，靠输入框上方的「粘贴图片」：页面里记住了就算复制成功（局域网地址写不了剪贴板也行）
        useCopiedImage.getState().remember(picture)
        // 窗口拉窄的电脑也是手机外框，但用的是 Ctrl+V：等真的放进剪贴板了再说「已复制」，没成也要说
        if (mobile && !(mainlyMouse() && canCopyImage())) {
          setNote(t('chat.copiedImage'))
          if (canCopyImage()) void copyImageFrom(fileUrl(picture.id))
          return
        }
        copyPicture(fileUrl(picture.id), setNote, t)
      },
    })
  }
  // 下载：右键、长按按在哪张图、哪个视频、哪个文件上就下那个，按在别处下第一张图；有好几个文件再给「全部下载」，打成一个 zip。
  // 安卓 App 里存进相册
  if (canDownload()) {
    const files = m.attachments.filter(downloadable)
    const media = (a: Message['attachments'][number]) => a.image || a.mimeType.startsWith('video/')
    const one = files.find((a) => a.id === props.imageId) ?? files.find(media)
    if (one) {
      items.push({ key: 'download', label: t('chat.downloadOne'), icon: <DownloadIcon />, onSelect: () => downloadAttachments([one.id]) })
    }
    if (files.length > 1) {
      items.push({
        key: 'downloadAll',
        label: t('chat.downloadAll', { count: files.length }),
        icon: <DownloadIcon />,
        onSelect: () => downloadAttachments(files.map((a) => a.id)),
      })
    }
  }
  // 存到「我的文件」：聊天里的文件不会自己出现在「文件」页，要留着的从这里存。
  // 按在哪张图、哪个视频、哪个文件上就存那个；有好几个文件时按在别处只给「全部存」，不猜是哪一个
  const saveable = m.attachments.filter(downloadable)
  const target = saveable.length === 1 ? saveable[0] : saveable.find((a) => a.id === props.imageId)
  if (target) {
    items.push({ key: 'saveToDrive', label: t('drive.saveToDrive'), icon: <FolderIcon />, onSelect: () => void saveFiles([target.id]) })
  }
  if (saveable.length > 1) {
    items.push({
      key: 'saveAllToDrive',
      label: t('drive.saveAllToDrive', { count: saveable.length }),
      icon: <FolderIcon />,
      onSelect: () => void saveFiles(saveable.map((a) => a.id)),
    })
  }
  // 添加到贴纸（ADR-0032）：贴纸收藏那一张；图片（包括 GIF）直接加进我的收藏，GIF 原样、别的缩到 512
  if (m.sticker || picture) {
    const sticker = m.sticker
    items.push({
      key: 'addSticker',
      label: t('stickers.addToStickers'),
      icon: <StarIcon />,
      onSelect: () => {
        void (async () => {
          try {
            if (sticker) {
              await saveSticker(sticker.id)
            } else if (picture) {
              const res = await fetch(fileUrl(picture.id), { credentials: 'same-origin' })
              if (!res.ok) throw new ApiError(res.status, 'download_failed')
              const blob = await res.blob()
              await addFavorite(await prepareSticker(blob.type ? blob : new Blob([blob], { type: picture.mimeType })))
            }
            await refreshStickers(client)
            setNote(t('stickers.addedNote'))
          } catch (e) {
            setNote(stickerError(e, t))
          }
        })()
      },
    })
  }
  items.push({ key: 'forward', label: t('chat.forward'), icon: <ForwardIcon />, onSelect: openForward })
  // 选几条一起转发（像 Telegram）。手机上长按消息旁边的空白处也能直接进入多选，电脑上右键菜单里有
  items.push({ key: 'select', label: t('chat.select'), icon: <ListChecksIcon />, onSelect: () => startSelecting(m) })
  // 公告模式下的成员不能置顶（服务器也会拒绝）
  if (canReply) {
    items.push({
      key: 'pin',
      label: pinned ? t('chat.unpinMessage') : t('chat.pinMessage'),
      icon: pinned ? <PinOffIcon /> : <PinIcon />,
      onSelect: () => void togglePin(),
    })
  }
  // 像 Teams：我发的每一条都能看谁读了（「已读 3/5」，点开是名单）。别人打开会话就算读了。「我的笔记」只有自己，不给
  if (mine && conversationType !== 'self' && reads && reads.length > 0) {
    const receipt = readByFor(m, reads)
    items.push({
      key: 'readBy',
      label: t('chat.receipt.count', { read: receipt.readers.length, total: receipt.total }),
      icon: <EyeIcon />,
      onSelect: () => openReadBy(receipt),
    })
  }
  // 自己的消息不算未读（服务器的未读数跳过自己发的），标了也没有变化，所以不给
  if (!mine) items.push({ key: 'unread', label: t('chat.markUnread'), icon: <EyeOffIcon />, onSelect: () => void markAsUnread() })
  // 只有附件、没有文字的消息没什么可编辑的
  // 发出超过时限（默认 24 小时，按服务器时间）就不能再编辑、撤回；卡在边上时服务器回 409，由调用的地方提示
  if (mine && m.body !== '' && !passed(m.editableUntil)) items.push({ key: 'edit', label: t('chat.edit'), icon: <PencilIcon />, onSelect: onEdit })
  // 删除：谁的消息都能只对自己删；自己的、还能撤回的，弹窗里还能选为所有人撤回（DeleteMessageDialog）
  items.push({ key: 'delete', label: t('chat.delete'), danger: true, icon: <TrashIcon />, onSelect: onDelete })
  return items
}

/**
 * 手机上点一下或长按消息弹出的操作层：后面的聊天变暗虚化，按住的那条气泡亮出来、原地浮起；
 * 上面一排常用表情（最右「+」展开全部表情），下面贴着一个带图标的菜单。自己的消息靠右，别人的靠左。
 * 气泡在屏幕很下面时整块往上挪，太长的气泡只露出一部分，表情和菜单总是看得到。
 * 编辑过的消息最上面一行「编辑于 … · 查看编辑记录」（手机没有悬停，点它打开编辑记录）。
 * 用原生 <dialog>，自带焦点限制和 Esc；点暗处关掉
 */
function ActionSheet({ anchor, tapped, startAll, mine, title, preview, edited, onHistory, items, quick, isPressed, onReact, onClose }: {
  /** 按住的那块气泡：照它的位置摆，并在上面放一份一样的 */
  anchor: HTMLElement
  /** 点一下打开的：手快连点两下时，第二下不算 */
  tapped: boolean
  /** 从双击的表情条点「＋」来的：直接摊开全部表情，点暗处一次就关 */
  startAll: boolean
  mine: boolean
  title: string
  /** 读屏念的：长按的是哪条（贴纸写「贴纸 😂」，只有附件写文件名）；看得见的是上面那份气泡 */
  preview: string
  /** 「编辑于 今天 20:25」；没编辑过是 null */
  edited: string | null
  onHistory: () => void
  items: ConvoMenuItem[]
  /** 最上面那一排：常用表情，加上我放过的 */
  quick: readonly string[]
  isPressed: (emoji: string) => boolean
  onReact: (emoji: string) => void
  onClose: () => void
}) {
  const { t } = useTranslation()
  const ref = useRef<HTMLDialogElement>(null)
  const stack = useRef<HTMLDivElement>(null)
  const copy = useRef<HTMLDivElement>(null)
  const downOnBackdrop = useRef(false)
  const touched = useRef(false)
  const [opened] = useState(() => performance.now())
  const [all, setAll] = useState(startAll)

  // 要在下面量高度、摆位置之前打开：没打开的 <dialog> 不显示，量出来高度是 0，「放不下往上挪」就不起作用，
  // 按住靠下的消息时菜单会一路排到屏幕外面
  useLayoutEffect(() => {
    const dialog = ref.current
    if (dialog && !dialog.open) dialog.showModal?.()
    // 手指点开的：焦点放在这一层上，不落在第一个表情上（刚打开的网页会给它画一圈紫边，看着像已经选了它）
    if (usingPointer()) dialog?.focus()
  }, [])

  // 放一份和按住的那块一样的气泡（不能点、读屏不念、不带 id）
  useLayoutEffect(() => {
    const host = copy.current
    if (!host) return
    const clone = anchor.cloneNode(true) as HTMLElement
    clone.removeAttribute('style')
    for (const el of [clone, ...clone.querySelectorAll('[id]')]) el.removeAttribute('id')
    clone.style.width = `${anchor.getBoundingClientRect().width}px`
    host.replaceChildren(clone)
    // 气泡的颜色、圆角挂在 .msg 那一行的类上（自己的是紫色）：外层带上同样的类
    const row = anchor.closest('.msg')
    const kept = ['msg', 'is-mine', 'is-grouped', 'is-bare', 'is-sticker', 'is-mentioned', 'is-stamped']
    host.className = ['msg-focus-bubble', ...kept.filter((c) => row?.classList.contains(c))].join(' ')
  }, [anchor])

  // 摆位置：气泡尽量盖在原来那条上；整块放不下就往上挪，还放不下就把气泡截短
  useLayoutEffect(() => {
    const box = stack.current
    const host = copy.current
    if (!box || !host) return
    const rect = anchor.getBoundingClientRect()
    // 上下留出刘海、状态栏和底部横条、系统导航栏（安卓 App 是全面屏，导航栏盖在网页上）：
    // 这一层的 padding 就是这些安全区（chat.css 的 .msg-focus），只拿来量
    const dialog = ref.current
    const insets = dialog ? getComputedStyle(dialog) : null
    const top = 12 + (parseFloat(insets?.paddingTop ?? '') || 0)
    const bottom = (dialog?.clientHeight || window.innerHeight) - 12 - (parseFloat(insets?.paddingBottom ?? '') || 0)
    const room = bottom - top
    // 左右：整块铺满屏幕（两边各留 8px），里面每一块（表情条、气泡、菜单或表情面板）各自尽量对齐原来那条气泡，
    // 太宽放不下就往回挪，不超出屏幕（别人的消息在左边，常用表情条和表情面板比气泡宽，以前会伸出右边）
    box.style.left = '8px'
    box.style.right = '8px'
    const span = box.clientWidth
    const offset = mine ? window.innerWidth - 8 - rect.right : rect.left - 8
    for (const child of box.children) {
      if (!(child instanceof HTMLElement)) continue
      child.style.marginLeft = ''
      child.style.marginRight = ''
      const shift = `${Math.max(0, Math.min(offset, span - child.offsetWidth))}px`
      if (mine) child.style.marginRight = shift
      else child.style.marginLeft = shift
    }
    host.style.maxHeight = ''
    const extra = box.offsetHeight - host.offsetHeight
    if (box.offsetHeight > room) host.style.maxHeight = `${Math.max(64, room - extra)}px`
    const height = box.offsetHeight
    const wanted = rect.top - host.offsetTop
    box.style.top = `${Math.max(top, Math.min(wanted, bottom - height))}px`
  }, [anchor, mine, all])

  // 算不算点在暗处：这一层本身，或者里面那一整块的空白（它铺满屏幕宽度，表情条、面板旁边、中间的缝都是它）
  const onBackdrop = (target: EventTarget) => target === ref.current || target === stack.current

  // 先关掉再做事：关的时候焦点才会回到原来的地方
  const done = (action: () => void) => {
    ref.current?.close?.()
    action()
  }

  // 点暗处、按 Esc：开着全部表情时先收起来，回到常用表情和菜单；再来一次才整层关掉
  const back = () => {
    if (all && !startAll) setAll(false)
    else done(() => {})
  }

  return (
    <dialog
      ref={ref}
      className="msg-focus"
      tabIndex={-1}
      aria-label={title}
      onClose={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
      // 长按松手时跟来的那个 click 会落在刚打开的这一层上（可能正好是某个菜单项或暗处）：
      // 手指重新按下之前的点击一律不算，免得一打开就点中了什么
      onPointerDown={(e) => {
        if (tapped && performance.now() - opened < DOUBLE_TAP_MS) return
        touched.current = true
        downOnBackdrop.current = onBackdrop(e.target)
      }}
      // 点暗处松手就关：不等 click（安卓上手指还按着时层就出来了，接着的长按、选字会把那个 click 吞掉，点空白关不掉）
      // 处理过了就清掉标记：跟着来的 click 不再算一次（不然收起表情面板后马上又整层关掉）
      onPointerUp={(e) => {
        if (onBackdrop(e.target) && downOnBackdrop.current) {
          // 这一下要整层关掉时：手指松开后浏览器还会补一个 click，层已经没了，它会落到下面的东西上
          // （比如顶上的聊天标题，点了就弹出对方的资料卡）。手指点的才有这个 click，吞掉它
          if ((!all || startAll) && (e.pointerType === 'touch' || e.pointerType === 'pen')) swallowNextClick()
          back()
        }
        downOnBackdrop.current = false
      }}
      // 层里不弹系统的长按菜单（选字、复制）
      onContextMenu={(e) => e.preventDefault()}
      onClickCapture={(e) => {
        // 键盘（回车、空格）的点击不带指针（detail 是 0），照常算
        if (touched.current || e.detail === 0) return
        e.preventDefault()
        e.stopPropagation()
      }}
      // 点暗处关掉（在暗处按下又在暗处松开的才算）
      onClick={(e) => {
        if (onBackdrop(e.target) && downOnBackdrop.current) back()
        downOnBackdrop.current = false
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault()
          back()
        }
      }}
    >
      <div ref={stack} className={`msg-focus-stack${mine ? ' is-mine' : ''}`}>
        {preview && (
          <p className="msg-sheet-preview visually-hidden">
            <EmojiText text={preview} />
          </p>
        )}
        {edited && (
          <button type="button" className="msg-focus-edited" onClick={() => done(onHistory)}>
            {edited} · {t('chat.editHistoryLink')}
          </button>
        )}
        <div className="msg-focus-emoji">
          {quick.map((emoji) => (
            <button
              key={emoji}
              type="button"
              aria-label={emoji}
              aria-pressed={isPressed(emoji)}
              onClick={() => done(() => onReact(emoji))}
            >
              <Emoji emoji={emoji} />
            </button>
          ))}
          <button type="button" aria-label={t('chat.react')} aria-expanded={all} onClick={() => setAll((v) => !v)}>
            <CirclePlusIcon />
          </button>
        </div>
        <div ref={copy} className="msg-focus-bubble" aria-hidden="true" inert />
        {all ? (
          <div className="msg-focus-picker" role="group" aria-label={t('chat.react')}>
            <EmojiPanel isPressed={isPressed} onPick={(emoji) => done(() => onReact(emoji))} />
          </div>
        ) : (
          <div className="msg-focus-menu" role="menu" aria-label={title}>
            {items.map((item) => (
              <button
                key={item.key}
                type="button"
                role="menuitem"
                className={item.danger ? 'is-danger' : undefined}
                onClick={() => done(item.onSelect)}
              >
                {item.icon && (
                  <span className="msg-focus-menu-icon" aria-hidden="true">
                    {item.icon}
                  </span>
                )}
                <span className="msg-focus-menu-label">{item.label}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </dialog>
  )
}

/** 点一下打开操作层后，这么久以内（毫秒）的下一次按下算连点的第二下 */
const DOUBLE_TAP_MS = 300

/** 吞掉接下来很快到的那一个 click（手指松开后浏览器补的那个）；过一会儿没来就不管了 */
function swallowNextClick() {
  const swallow = (e: MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    stop()
  }
  const stop = () => {
    window.removeEventListener('click', swallow, true)
    clearTimeout(timer)
  }
  window.addEventListener('click', swallow, true)
  const timer = setTimeout(stop, 500)
}

/** 面板大小，和 chat.css 的 .emoji-picker 一样 */
const PICKER_W = 360
const PICKER_H = 440

/**
 * 「+」打开的完整表情面板。挂在 body 上、固定定位（消息列表会裁掉超出的部分）：
 * 优先在按钮下面，放不下就在上面；自己的消息靠右对齐。点外面、滚动消息列表、改窗口大小都会关掉。
 */
function EmojiPicker({ anchor, at, mine, isPressed, onPick, onClose }: {
  /** 工具栏的「+」；右键菜单打开的没有按钮（菜单已经关了），给 at：那个「+」当时的位置 */
  anchor?: React.RefObject<HTMLButtonElement | null>
  at?: DOMRect
  mine: boolean
  isPressed: (emoji: string) => boolean
  onPick: (emoji: string) => void
  onClose: (restoreFocus: boolean) => void
}) {
  const { t } = useTranslation()
  const ref = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const panel = ref.current
    const box = at ?? anchor?.current?.getBoundingClientRect()
    if (!panel || !box) return
    const width = Math.min(PICKER_W, window.innerWidth - 16)
    const height = Math.min(PICKER_H, window.innerHeight - 16)
    let top = box.bottom + 6
    if (top + height > window.innerHeight - 8) top = Math.max(8, box.top - 6 - height)
    const left = Math.min(Math.max(8, mine ? box.right - width : box.left), window.innerWidth - width - 8)
    panel.style.top = `${top}px`
    panel.style.left = `${left}px`
    panel.style.width = `${width}px`
    panel.style.height = `${height}px`
  }, [anchor, at, mine])

  useEffect(() => {
    const inside = (target: EventTarget | null) =>
      target instanceof Node && (ref.current?.contains(target) || anchor?.current?.contains(target))
    const onDown = (e: PointerEvent) => {
      if (!inside(e.target)) onClose(false)
    }
    // 人自己滚才关；别人发来消息、点了表情，列表自己会动，正挑着的面板不能没了（和 ConvoMenu 一样）
    const onWheel = (e: WheelEvent) => {
      if (!inside(e.target)) onClose(false)
    }
    const onResize = () => onClose(false)
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('wheel', onWheel, { capture: true, passive: true })
    window.addEventListener('resize', onResize)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('wheel', onWheel, true)
      window.removeEventListener('resize', onResize)
    }
  }, [anchor, onClose])

  return createPortal(
    <div
      ref={ref}
      className="emoji-picker"
      role="group"
      aria-label={t('chat.react')}
      // 挂在 body 上，但 React 的事件还会冒到消息上：在这里拦住
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Escape') onClose(true)
      }}
    >
      <EmojiPanel focusSearch isPressed={isPressed} onPick={onPick} />
    </div>,
    document.body,
  )
}
