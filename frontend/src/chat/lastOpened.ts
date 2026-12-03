/** 记住每个团队上次打开的会话，下次进团队直接打开它 */
export const lastOpened = (teamId: string) => localStorage.getItem(`chat:last:${teamId}`)

export const rememberOpened = (teamId: string, conversationId: string) =>
  localStorage.setItem(`chat:last:${teamId}`, conversationId)
