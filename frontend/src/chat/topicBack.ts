import { useLocation } from 'react-router'

/**
 * 话题从哪里点进来的：点话题的链接把当前地址记在 location.state 里，话题页的返回就回那里
 * （手机「团队」页点开的话题返回「团队」页，不是频道）。没有记（直接打开、从频道里点开）时返回所属频道。
 */
export interface TopicBackState {
  topicBack: string
}

/** 链接上用：把现在这一页记下来 */
export function useTopicBackState(): TopicBackState {
  const location = useLocation()
  return { topicBack: `${location.pathname}${location.search}` }
}

/** 话题页上用：记下的那一页，没有就是 null */
export function topicBackOf(state: unknown): string | null {
  const back = (state as Partial<TopicBackState> | null)?.topicBack
  return typeof back === 'string' && back.startsWith('/') ? back : null
}
