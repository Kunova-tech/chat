// 剪贴板变成了一张图：是刚截的，还是我们自己放进去的？
// 聊天里「复制图片」、图片编辑器的复制，还有桌面版框选后「发到聊天」（外壳同时放进剪贴板），浏览器都照样通知一次「剪贴板变了」，
// 里面也只有一张图，和截图分不出来。所以自己写的时候记一下，这一小段时间里来的不算截图（chat/useShotSuggestions.ts）。
// 过了马上恢复，之后真的截图照样问

/** 通知比写完晚到：无头 Edge 里量过，小图 0–2 毫秒，13 MB 的图 26 毫秒。真电脑的剪贴板、页面正忙时会再慢一点，留一秒 */
const AFTER_WRITE_MS = 1000
/** 写的过程最多算这么久（13 MB 的图 0.1 秒）：万一浏览器一直不回话，也不会一直挡着 */
const WRITING_MS = 10_000
/** 外壳放的：窗口提到前台、网页有了焦点才来通知，多等一会儿 */
const FROM_SHELL_MS = 3000

let until = 0
/** 这次写的已经来过通知了 */
let noticed = false
/** 写完时人已经切走了（大图要复制一两秒）：通知等回到这一页才来，那时早过了时间，所以记着下一次就是它 */
let owed = false

/** 图准备好了，开始往剪贴板里写（下载图的时间不算：网慢时要十几秒，这期间真的截图还要能问） */
export function ownImageWriting() {
  until = Date.now() + WRITING_MS
  noticed = false
}

/** 写完了。没写成就不会来通知，马上恢复 */
export function ownImageWritten(ok: boolean) {
  until = ok ? Date.now() + AFTER_WRITE_MS : 0
  owed = ok && !noticed && !document.hasFocus()
}

/** 桌面版：外壳把交给网页的那张图也放进了剪贴板 */
export function ownImageFromShell() {
  until = Date.now() + FROM_SHELL_MS
}

/** 收到一次「剪贴板变了」：是不是自己放的。每次通知问一回，「记着下一次」的用掉就没了 */
export function takeOwnImage(): boolean {
  const own = owed || Date.now() < until
  noticed = own
  owed = false
  return own
}
