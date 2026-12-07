// 记着电脑现在是不是锁屏或睡眠中。不依赖 Electron，方便单元测试；main.ts 把 powerMonitor 的事件接进来。
// 锁屏和睡眠分开记：睡眠前已经锁屏的话，唤醒后还是锁着，要等解锁。

export interface LockTracker {
  onLock(): void
  onUnlock(): void
  onSuspend(): void
  onResume(): void
  /** 锁屏或睡眠中 */
  isLocked(): boolean
}

export function createLockTracker(): LockTracker {
  let screenLocked = false
  let suspended = false
  return {
    onLock: () => {
      screenLocked = true
    },
    onUnlock: () => {
      screenLocked = false
    },
    onSuspend: () => {
      suspended = true
    },
    onResume: () => {
      suspended = false
    },
    isLocked: () => screenLocked || suspended,
  }
}
