import { useMessageStore } from './messageStore'

// 自己刚发的图片、视频在本机的预览（选文件时就有的 blob: 地址），按服务器上的附件 id 记着。
// 发出去以后消息里的图先拿它垫在底下：服务器的缩略图还没下载完时不空着、不闪；视频直接用它画第一帧，不用再从服务器拿。
// 那条消息不再「发送中」（服务器收到了、或者删掉了）以后再过一会儿释放，这时候服务器的图早就显示出来了

export interface LocalPreview {
  /** 草稿的 key：上传中、发送中、发出去以后都用它当格子的 key，图片换成服务器的地址时格子不重画 */
  key: string
  url: string
}

/** 消息不再「发送中」以后，本机预览再留多久 */
export const KEEP_AFTER_SENT_MS = 60_000

const byAttachment = new Map<string, LocalPreview>()
/** 还在「发送中」的消息（clientMsgId）用着哪些附件的预览 */
const byMessage = new Map<string, { conversationId: string; ids: string[] }>()
let watching = false

export const localPreview = (attachmentId: string): LocalPreview | undefined => byAttachment.get(attachmentId)

/** 这条消息（刚交给 sync 的 send）的附件有本机预览：记下来，消息不再「发送中」后过一会儿释放 */
export function holdPreviews(conversationId: string, clientMsgId: string, previews: [string, LocalPreview][]) {
  if (previews.length === 0) return
  for (const [id, preview] of previews) byAttachment.set(id, preview)
  byMessage.set(clientMsgId, { conversationId, ids: previews.map(([id]) => id) })
  if (!watching) {
    watching = true
    useMessageStore.subscribe(check)
  }
  check()
}

function check() {
  const { pending } = useMessageStore.getState()
  for (const [clientMsgId, { conversationId, ids }] of byMessage) {
    if (pending[conversationId]?.some((p) => p.clientMsgId === clientMsgId)) continue
    byMessage.delete(clientMsgId)
    window.setTimeout(() => drop(ids), KEEP_AFTER_SENT_MS)
  }
}

function drop(ids: string[]) {
  for (const id of ids) {
    const preview = byAttachment.get(id)
    if (!preview) continue
    URL.revokeObjectURL(preview.url)
    byAttachment.delete(id)
  }
}

/** 退出登录：全部释放 */
export function dropAllPreviews() {
  drop([...byAttachment.keys()])
  byMessage.clear()
}
