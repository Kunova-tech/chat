import type { SearchHit } from '../api/types'
import { conversationPath } from '../api/conversations'

/** 点搜索结果去哪：聊天里的去 /chat/c/{会话}，频道里的去 /t/{团队}/c/{会话}；带上消息 id 和号，打开后跳到那条 */
export const searchHitPath = (hit: SearchHit) =>
  `${conversationPath({ id: hit.conversationId, teamId: hit.teamId })}?m=${hit.messageId}&seq=${hit.seq}`
