import { useSyncExternalStore } from 'react'

const subscribe = (cb: () => void) => {
  document.addEventListener('visibilitychange', cb)
  return () => document.removeEventListener('visibilitychange', cb)
}

/** 页面现在在不在后台（切走了标签页、App 退到后台） */
export const useIsHidden = () => useSyncExternalStore(subscribe, () => document.visibilityState === 'hidden', () => false)
