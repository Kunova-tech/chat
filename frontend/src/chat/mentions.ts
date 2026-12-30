/** 输入 @ 时的候选人：输入框（Composer）和发图预览的说明框（DraftPhotoViewer）共用，名单画在 MentionList */
export interface Suggestion {
  key: string
  /** 插进正文的文字，例如 @王芳 */
  label: string
  name: string
  hint?: string
  userId?: string
  avatarUrl?: string | null
}

/** 光标前面正在输入的 @…（紧跟在图片后面也算开头） */
export function mentionQuery(text: string, caret: number) {
  const match = /(^|[\s￼])@([^\s@￼]{0,20})$/.exec(text.slice(0, caret))
  return match ? { query: match[2], start: caret - match[2].length - 1 } : null
}
