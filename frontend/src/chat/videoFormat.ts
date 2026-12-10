import { isIOS } from '../lib/ios'

/**
 * 苹果的浏览器（iPhone、iPad 上所有浏览器，Mac 上的 Safari）：都是 WebKit，navigator.vendor 是 Apple。
 * Mac 上的 Chrome、Edge 的 vendor 是 Google，不算
 */
export function isAppleWebKit(): boolean {
  if (typeof navigator === 'undefined') return false
  return isIOS() || navigator.vendor === 'Apple Computer, Inc.'
}

const WEBM = ['video/webm;codecs=vp8,opus', 'video/webm', 'video/webm;codecs=vp9,opus']
const MP4 = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4']

/**
 * 浏览器录视频用什么格式（MediaRecorder 的 mimeType），一个都不支持时空串（让浏览器自己挑）。
 * - Chrome、Edge、安卓、Firefox 先 webm。Edge 说能录 mp4，录出来却只有声音没有画面（实测），所以 mp4 排在后面。
 * - 苹果的浏览器先 mp4。iOS 18.4 起 Safari 也说能录 webm，录出来的竖屏视频转了 90 度、在 iPhone 上播出来是黑的，
 *   以前 webm 排第一，新 iPhone 录的就成了黑屏。Safari 录的 mp4 是好的，别的设备也都能放。
 */
export function pickVideoType(apple = isAppleWebKit()): string {
  if (typeof MediaRecorder === 'undefined') return ''
  const wanted = apple ? [...MP4, ...WEBM] : [...WEBM, ...MP4]
  return wanted.find((type) => MediaRecorder.isTypeSupported?.(type)) ?? ''
}
