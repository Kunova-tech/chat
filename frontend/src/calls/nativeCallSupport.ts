import { native } from '../native/bridge'

/** 外壳有没有原生通话画面要的接口（还要看 getInfo 的 nativeCall，见 NativeCall.tsx） */
export function hasNativeCall() {
  return !!(native?.openNativeCall && native.closeNativeCall && native.showNativeCall)
}
