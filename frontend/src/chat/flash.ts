/**
 * 把某条消息（或「新消息」分隔线）滚到消息列表中间。只动消息列表自己的滚动条：
 * scrollIntoView 会把外面每一层都滚一下，连 overflow: hidden 的整页也会被推上去，底部露出一块空白、还滚不回来
 */
export function centerInList(target: HTMLElement, smooth = false) {
  const box = target.closest<HTMLElement>('.msg-scroll')
  if (!box) return
  const at = target.getBoundingClientRect()
  const view = box.getBoundingClientRect()
  const top = Math.max(0, box.scrollTop + (at.top - view.top) - (box.clientHeight - at.height) / 2)
  if (smooth && typeof box.scrollTo === 'function') box.scrollTo({ top, behavior: 'smooth' })
  else box.scrollTop = top
}

/** 让某条消息闪一下（跳到引用的原消息、从搜索结果打开时） */
export function flashMessage(target: HTMLElement) {
  target.classList.remove('is-flash')
  void target.offsetWidth
  target.classList.add('is-flash')
  window.setTimeout(() => target.classList.remove('is-flash'), 1600)
}
