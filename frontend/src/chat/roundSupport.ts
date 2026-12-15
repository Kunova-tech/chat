import { canvasRecording, cameraSupport } from './cameraSupport'
import { ClipRecorder } from './clipRecorder'

/** 这个浏览器能不能录视频消息（相机里的「视频消息」模式）：要摄像头、能把 canvas 录下来 */
export function roundSupport(): 'ok' | 'insecure' | 'unsupported' {
  const camera = cameraSupport()
  if (camera !== 'ok') return camera
  return canvasRecording() && ClipRecorder.supported() ? 'ok' : 'unsupported'
}
