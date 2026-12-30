// 分片上传：大文件切成一块一块传，每块一个请求（后端 UploadSessions）。
// 正式环境前面的代理要求 60 秒内收完一个请求，网慢时一个请求传几百 MB 一定失败；分成小块就没事，断了也从断的地方接着传。
import { ApiError, api, csrfToken, del, ensureCsrf } from './client'

/** 超过这么大的文件分片传，不超过的还是一个请求传完（少几个来回） */
export const SINGLE_REQUEST_MAX = 8 * 1024 * 1024
/** 一块从 4 MB 开始：网快（一块不到 8 秒）加倍，网慢（超过 25 秒）减半，在 1–16 MB 之间（后端最多收 16 MB） */
export const FIRST_CHUNK = 4 * 1024 * 1024
export const MIN_CHUNK = 1024 * 1024
export const MAX_CHUNK = 16 * 1024 * 1024
/** 一块失败（断网、服务器正在部署）后等多久再试，试完这几次还不行才算失败（加起来一分多钟） */
const RETRY_WAITS = [1000, 2000, 4000, 8000, 15_000, 15_000, 15_000]

export interface UploadStatus {
  id: string
  size: number
  received: number
}

/** 已经取消了就抛 ApiError(0, 'aborted')。每次等待之后都要看一下：等的时候取消，xhr 还没有，停不掉它 */
export function stopIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw new ApiError(0, 'aborted')
}

/** 一个请求传完的小文件最多等这么久（代理 60 秒就会断开）：连接卡死时浏览器不会自己报错 */
export const SINGLE_TIMEOUT_MS = 120_000
/** 开始上传、问传到哪了这种小请求最多等这么久：连接卡死时它们不会自己失败，会一直占着排队的位置 */
const QUICK_MS = 30_000

/** 发一个小请求，超时算断网；signal 停掉时抛 aborted */
async function quick<T>(path: string, init: RequestInit, signal?: AbortSignal): Promise<T> {
  stopIfAborted(signal)
  const controller = new AbortController()
  const stop = () => controller.abort()
  const timer = setTimeout(stop, QUICK_MS)
  signal?.addEventListener('abort', stop)
  try {
    return await api<T>(path, { ...init, signal: controller.signal })
  } catch (e) {
    stopIfAborted(signal)
    throw e
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', stop)
  }
}

/** 开始一个分片上传；断网、服务器正在部署时等一下再试 */
export async function startUpload(fileName: string, size: number, signal?: AbortSignal): Promise<UploadStatus> {
  for (let failures = 0; ; failures++) {
    try {
      return await quick<UploadStatus>('/api/uploads', { method: 'POST', body: JSON.stringify({ fileName, size }) }, signal)
    } catch (e) {
      if (!(e instanceof ApiError) || e.code === 'aborted' || !(e.status === 0 || e.status >= 500) || failures >= RETRY_WAITS.length) throw e
      await uploadTiming.wait(RETRY_WAITS[failures])
      stopIfAborted(signal)
    }
  }
}

/** 测试里把等待换成马上 */
export const uploadTiming = { wait: (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)) }

/**
 * 把文件分片传上去，返回 uploadId（交给「发到会话」「传到网盘」的接口）。onProgress 是 0–1。
 * signal 停掉时不传了，后端那份也删掉，抛 ApiError(0, 'aborted')
 */
export async function sendInParts(file: Blob & { name?: string }, onProgress: (fraction: number) => void,
  signal?: AbortSignal): Promise<string> {
  stopIfAborted(signal)
  const started = await startUpload(file.name || 'file', file.size, signal)
  const id = started.id
  const cancel = () => void del(`/api/uploads/${id}`).catch(() => undefined)
  let received = started.received
  let chunk = FIRST_CHUNK
  let failures = 0
  try {
    while (received < file.size) {
      stopIfAborted(signal)
      const part = file.slice(received, Math.min(file.size, received + chunk))
      const begin = Date.now()
      try {
        const at = received
        received = await putPart(id, at, part, (loaded) => onProgress((at + loaded) / file.size), signal)
        failures = 0
        const seconds = (Date.now() - begin) / 1000
        if (seconds < 8) chunk = Math.min(MAX_CHUNK, chunk * 2)
        else if (seconds > 25) chunk = Math.max(MIN_CHUNK, Math.floor(chunk / 2))
      } catch (e) {
        if (!(e instanceof ApiError) || e.code === 'aborted' || !retryable(e)) throw e
        if (failures >= RETRY_WAITS.length) throw e
        // 可能是这块太大、网太慢：下次小一点
        chunk = Math.max(MIN_CHUNK, Math.floor(chunk / 2))
        await uploadTiming.wait(RETRY_WAITS[failures++])
        stopIfAborted(signal)
        // 那一块可能其实收到了（只是回应丢了）：问一下收到哪了
        received = (await quick<UploadStatus>(`/api/uploads/${id}`, {}, signal).catch(() => ({ received }))).received
      }
    }
    onProgress(1)
    // 最后一块传完才取消的（回应丢了、问过才知道收齐了）也算取消
    stopIfAborted(signal)
    return id
  } catch (e) {
    cancel()
    throw e
  }
}

/** 传完的上传交给 finish（「发到会话」之类）；它失败了就把后端那份删掉 */
export async function finishUpload<T>(id: string, finish: (id: string) => Promise<T>): Promise<T> {
  try {
    return await finish(id)
  } catch (e) {
    void del(`/api/uploads/${id}`).catch(() => undefined)
    throw e
  }
}

/** 断网、超时、服务器忙或者正在部署（502–504）、位置对不上（查一下再接着传）可以再试 */
function retryable(e: ApiError) {
  return e.status === 0 || e.status === 409 || e.status === 429 || e.status >= 500
}

/** 传一块，返回后端已经收到的字节数 */
async function putPart(id: string, offset: number, part: Blob, onProgress: (loaded: number) => void,
  signal?: AbortSignal): Promise<number> {
  await ensureCsrf()
  stopIfAborted(signal)
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('PUT', `/api/uploads/${id}?offset=${offset}`)
    xhr.withCredentials = true
    // 比代理的 60 秒稍长：卡住了就当失败，重试时换小一点的块
    xhr.timeout = 90_000
    const token = csrfToken()
    if (token) xhr.setRequestHeader('X-XSRF-TOKEN', token)
    xhr.setRequestHeader('Content-Type', 'application/octet-stream')
    xhr.upload.onprogress = (e) => onProgress(e.loaded)
    xhr.onload = () => {
      let body: { code?: string; received?: number } = {}
      try {
        body = JSON.parse(xhr.responseText)
      } catch {
        // 代理返回的 HTML 错误页之类
      }
      if (xhr.status >= 200 && xhr.status < 300 && typeof body.received === 'number') resolve(body.received)
      else reject(new ApiError(xhr.status, body.code ?? 'unknown'))
    }
    xhr.onerror = () => reject(new ApiError(0, 'network'))
    xhr.ontimeout = () => reject(new ApiError(0, 'network'))
    xhr.onabort = () => reject(new ApiError(0, 'aborted'))
    const abort = () => xhr.abort()
    signal?.addEventListener('abort', abort)
    xhr.onloadend = () => signal?.removeEventListener('abort', abort)
    xhr.send(part)
  })
}
