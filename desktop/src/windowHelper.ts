// 截图时要知道屏幕上每个窗口（和浏览器网页那一大块）的位置：windows.exe（native/windows.cs）。
// 每次按快捷键现启动它要 0.1 秒多，问浏览器的网页又要 0.3 秒左右（界面自动化每次都要重新加载）。
// 截图快捷键开着时让它一直开着（serve），按键时问一句，约 20 毫秒就回来。只读位置，不碰窗口。
// Mac 上是 chat-snap（native/mac/snap.swift，ADR-0034），说法一样，另外还管截屏（shot）。
import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'

export class WindowHelper {
  private child: ChildProcess | null = null
  private buffer = ''
  private queue: { command: string; resolve: (text: string | null) => void }[] = []
  private busy = false

  constructor(
    private readonly exe: string,
    private readonly debug: (...args: unknown[]) => void,
  ) {}

  get running(): boolean {
    return this.child !== null
  }

  start() {
    if (this.child || (process.platform !== 'win32' && process.platform !== 'darwin') || !fs.existsSync(this.exe)) return
    const child = spawn(this.exe, ['serve'], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true })
    this.child = child
    this.buffer = ''
    child.stdout!.setEncoding('utf8')
    child.stdout!.on('data', (chunk: string) => this.read(chunk))
    child.on('error', () => this.gone(child))
    child.on('exit', () => this.gone(child))
    child.stdin!.on('error', () => this.gone(child))
    // 先问一次：把界面自动化加载好，第一次按快捷键也快
    void this.ask('parts')
  }

  stop() {
    const child = this.child
    if (!child) return
    this.gone(child)
    child.stdin?.end()
    child.kill()
  }

  /** 问一句（list / parts / under x y；Mac 还有 shot、request）；它不在了、超时就是 null（外壳改用每次现启动） */
  ask(command: string, timeout = 1500): Promise<string | null> {
    if (!this.child) return Promise.resolve(null)
    return new Promise((resolve) => {
      let settled = false
      const timer = setTimeout(() => finish(null), timeout)
      const finish = (text: string | null) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve(text)
      }
      this.queue.push({ command, resolve: finish })
      this.next()
    })
  }

  private next() {
    if (this.busy || !this.child || !this.queue.length) return
    this.busy = true
    this.child.stdin!.write(`${this.queue[0].command}\n`)
  }

  private read(chunk: string) {
    this.buffer += chunk
    for (;;) {
      // 每个回答最后一行是「.」
      const end = this.buffer.startsWith('.\n') ? 0 : this.buffer.indexOf('\n.\n')
      if (end < 0) return
      const text = end === 0 ? '' : this.buffer.slice(0, end + 1)
      this.buffer = this.buffer.slice(end === 0 ? 2 : end + 3)
      const done = this.queue.shift()
      this.busy = false
      done?.resolve(text)
      this.next()
    }
  }

  private gone(child: ChildProcess) {
    if (this.child !== child) return
    this.child = null
    this.busy = false
    this.debug('window helper stopped')
    for (const item of this.queue.splice(0)) item.resolve(null)
  }
}
