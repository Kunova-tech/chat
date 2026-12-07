// 「标为未读」之后，这个会话在离开之前不再自动标已读：不然 MessageList 看到读到的位置落后了，
// 马上又把它读回去。离开会话（MessageList 卸载）时放开，下一次打开照常算已读。
const held = new Set<string>()

export const holdUnread = (conversationId: string) => void held.add(conversationId)
export const releaseUnread = (conversationId: string) => void held.delete(conversationId)
export const isUnreadHeld = (conversationId: string) => held.has(conversationId)
