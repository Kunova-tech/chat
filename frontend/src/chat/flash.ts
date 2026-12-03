/** 让某条消息闪一下（跳到引用的原消息、从搜索结果打开时） */
export function flashMessage(target: HTMLElement) {
  target.classList.remove('is-flash')
  void target.offsetWidth
  target.classList.add('is-flash')
  window.setTimeout(() => target.classList.remove('is-flash'), 1600)
}
