/** 会话头部的分页（消息 / 文件 / 置顶 / 日程） */
export type ConvoTab = 'messages' | 'files' | 'pins' | 'schedule'
export const CONVO_TABS: ConvoTab[] = ['messages', 'files', 'pins', 'schedule']

/** 地址里的 ?tab= 换成分页；不认识的当「消息」 */
export const tabOf = (value: string | null): ConvoTab =>
  CONVO_TABS.includes(value as ConvoTab) ? (value as ConvoTab) : 'messages'
