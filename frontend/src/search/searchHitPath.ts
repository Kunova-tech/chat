import type { SearchHit } from '../api/types'

/** 点一条搜索结果去的地方：打开会话并跳到那条消息 */
export const searchHitPath = (teamId: string, hit: SearchHit) =>
  `/t/${teamId}/c/${hit.conversationId}?m=${hit.messageId}&seq=${hit.seq}`
