// 安卓 App（0.7.0 起）自己压大视频：相册面板里选的、分享进来的大视频不读进网页（由外壳自己上传，见 shellUpload.ts），
// 网页的压缩（chat/videoCompress.ts）也就够不着。外壳用手机的硬件编码器压成 720p 的 MP4（compress/VideoCompressor.java），
// 规矩和网页一样，压好的文件留在外壳那边，再照常由外壳传。和网页压的排在同一个队里，一次只压一个
import { COMPRESS_MIN_BYTES, oneAtATime } from '../chat/videoCompress'
import { uuid } from '../lib/uuid'
import { native, type ListenerHandle } from './bridge'
import { nativeInfo } from './nativeInfo'
import { isShellFile, type ShellFile } from './shellUpload'

/** 外壳能不能压（getInfo 的 nativeCompress）；旧外壳没有，照原文件传 */
export async function shellCanCompress(): Promise<boolean> {
  if (!native?.compressVideo) return false
  return (await nativeInfo())?.nativeCompress === true
}

/** 值得让外壳试着压一下的（只看类型和大小）：外壳那边的视频，够大，还没压过 */
export const shellWorthTrying = (file: ShellFile) =>
  file.shell !== 'compressed' && file.type.startsWith('video/') && file.size > COMPRESS_MIN_BYTES

/**
 * 让外壳压一个视频：返回压好的文件（还在外壳那边，shell 是 'compressed'）；不压、压不了、不划算、出错、太慢、
 * 中途停掉（signal）都返回 null，调用方照原文件传。onProgress 是 0–1。排在别的视频后面时先等着
 */
export function compressInShell(file: ShellFile, options: { signal: AbortSignal; onProgress: (fraction: number) => void }): Promise<ShellFile | null> {
  return oneAtATime(options.signal, () => compressNow(file, options))
}

async function compressNow(file: ShellFile, { signal, onProgress }: { signal: AbortSignal; onProgress: (fraction: number) => void }) {
  const shell = native
  const compress = shell?.compressVideo
  if (!shell || !compress || file.shell === 'compressed') return null
  const job = uuid()
  const stop = () => void shell.cancelCompress?.({ job })?.catch(() => undefined)
  signal.addEventListener('abort', stop)
  let listener: ListenerHandle | undefined
  try {
    listener = await shell.addListener('compress', (event) => {
      if (event.job === job) onProgress(Math.min(1, Math.max(0, event.fraction)))
    })
    if (signal.aborted) return null
    const result = await compress.call(shell, { source: file.shell, id: file.id, job, name: file.name, type: file.type, size: file.size })
    if (!result.compressed) return null
    const smaller: ShellFile = { shell: 'compressed', id: result.id, name: result.name, size: result.size, type: result.type }
    // 压完那一下正好停掉了：压好的也不要了
    if (signal.aborted) {
      discardCompressed(smaller)
      return null
    }
    return smaller
  } catch {
    return null
  } finally {
    signal.removeEventListener('abort', stop)
    void Promise.resolve(listener?.remove()).catch(() => undefined)
  }
}

/** 外壳压好的文件用不上了（发出去了、删了附件、退出登录）：让外壳删掉。别的文件不管 */
export function discardCompressed(file: unknown) {
  if (isShellFile(file) && file.shell === 'compressed') void native?.discardCompressed?.({ id: file.id })?.catch(() => undefined)
}
