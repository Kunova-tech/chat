import type { MouseEvent as ReactMouseEvent } from 'react'
import { mediaMatches } from '../chat/useMediaQuery'

// 用的是鼠标还是手指。电脑上窗口拉窄、网页放大也会换成手机外框，光看宽度分不出来

/** 最近一次按下的是什么（mouse / touch / pen）；还没按过是空的 */
let lastPressed = ''
/** 最近一次按在哪 */
let pressedOn: EventTarget | null = null
/** 按下的那一刻正在打字（焦点在输入框里、键盘开着），或者开着点别处就收掉的面板、菜单 */
let putsAway = false
/** 同样宽度下见过的最高的可见高度 */
const tallest = new Map<number, number>()
/** 点别处就收掉的：输入框上面的表情、贴纸面板，「⋯」和右键菜单，消息的表情面板、双击弹出的那条表情 */
const POPUPS = '.sticker-panel, .convo-menu, .emoji-picker, .msg-react-bar'
/** 点过、按过之后还没用 Tab 走过：这时候落到按钮上的焦点是菜单、弹窗关掉后还回来的 */
let pointing = false

if (typeof window !== 'undefined') {
  // 在最外面、最先听：后面的处理可能会挪焦点、拦住事件
  window.addEventListener('pointerdown', (e) => {
    lastPressed = e.pointerType
    pressedOn = e.target
    const keyboard = keyboardOpen()
    putsAway = (keyboard && !!document.activeElement?.matches('textarea, input, [contenteditable="true"]')) || !!document.querySelector(POPUPS)
    pointing = true
  }, { capture: true, passive: true })
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Tab') pointing = false
  }, { capture: true, passive: true })
}

/**
 * 屏幕上的键盘开着：可见的高度比见过的矮一大截（iPhone、安卓都是）。只看焦点不行：安卓上用返回手势收起键盘，焦点还在输入框里。
 * 每次按下都量一下就够了，要点一下输入框键盘才会出来，那时量到的是没有键盘的高度。量不出来的老浏览器当成开着
 */
function keyboardOpen() {
  const view = window.visualViewport
  if (!view) return true
  // 双指放大网页时可见的那块也会变小：乘回去
  const width = Math.round(view.width * view.scale)
  const height = view.height * view.scale
  const most = Math.max(height, tallest.get(width) ?? 0)
  tallest.set(width, most)
  return most - height > 120
}

/** 主要用鼠标、触控板的设备（窗口拉窄了的电脑也是）；手机、平板不是，带触控笔的手机也不是 */
export const mainlyMouse = () => mediaMatches('(pointer: fine)')

/**
 * 这次点击、右键是鼠标点的（或键盘上的菜单键），不是手指点、长按带出来的。
 * Chrome、Edge、安卓在事件上写着是什么点的；Firefox、Safari 不一定写，就看刚才按下的是什么，再不行看这台设备有没有鼠标
 */
export function fromMouse(e: ReactMouseEvent | MouseEvent): boolean {
  const { pointerType } = ('nativeEvent' in e ? e.nativeEvent : e) as { pointerType?: string }
  const kind = pointerType || lastPressed
  return kind ? kind === 'mouse' : mediaMatches('(any-pointer: fine)')
}

/** 这次点击按下的时候正在打字，或者开着面板、菜单：手机上这一下是要把键盘、面板收掉 */
export const onlyPutsAway = () => putsAway

/**
 * 手指按下的不是这一块：按下以后画面挪了（收起面板、来了新消息），松手时点中的是挪到手指下面的另一条
 */
export const pressedElsewhere = (here: Element) =>
  pressedOn instanceof Node && pressedOn.isConnected && !here.contains(pressedOn)

/**
 * 碰的、指着的、有焦点的是不是这一块自己。从它打开的菜单（画在 body 下）、弹窗（看大图、贴纸大图，画在它里面、盖在最上面）不算，
 * 但 React 的事件会从那里一路传上来
 */
export const within = (box: Element, target: EventTarget | null) =>
  target instanceof Element && box.contains(target) && target.closest('dialog') === box.closest('dialog')

/**
 * 在用鼠标、手指（点过之后没按过 Tab）。鼠标点开的弹窗按 Esc、回车关掉，焦点回到原来的按钮上，
 * 浏览器会当成「用键盘走到这里」（:focus-visible），其实不是
 */
export const usingPointer = () => pointing
