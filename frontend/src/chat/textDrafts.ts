/** 输入框里打了一半的字，按会话记着：切换会话时草稿不丢，有新版本时也靠它判断能不能悄悄刷新 */
export const textDrafts = new Map<string, string>()

/** 有没有哪个会话里打了字还没发 */
export const hasTextDrafts = () => [...textDrafts.values()].some((text) => text.trim() !== '')
