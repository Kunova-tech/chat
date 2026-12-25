// 外壳的 getInfo 只问一次（版本、推送、有没有系统相机）：输入框这种每个会话都挂一次的组件也能直接用
import { useEffect, useState } from 'react'
import { native, type ChatNativeBridge, type NativeInfo } from './bridge'

let askedOf: ChatNativeBridge | undefined
let answer: Promise<NativeInfo | null> = Promise.resolve(null)
let known: NativeInfo | null | undefined

/** 外壳的信息；不在 App 里、或者问不到时是 null */
export function nativeInfo(): Promise<NativeInfo | null> {
  if (!native) return Promise.resolve(null)
  if (askedOf !== native) {
    askedOf = native
    known = undefined
    const asking = native
    answer = typeof native.getInfo === 'function' ? native.getInfo().catch(() => null) : Promise.resolve(null)
    void answer.then((info) => {
      if (askedOf === asking) known = info
    })
  }
  return answer
}

/** 已经问到的（不等）：点菜单、画菜单的时候看一眼用。还没问到时是 undefined，顺便去问 */
export function knownNativeInfo(): NativeInfo | null | undefined {
  void nativeInfo()
  return native ? known : null
}

/** 同上的 hook：还没问到时是 undefined */
export function useNativeInfo(): NativeInfo | null | undefined {
  const [info, setInfo] = useState<NativeInfo | null | undefined>(() => (native ? (askedOf === native ? known : undefined) : null))
  useEffect(() => {
    let alive = true
    void nativeInfo().then((i) => {
      if (alive) setInfo(i)
    })
    return () => {
      alive = false
    }
  }, [])
  return info
}
