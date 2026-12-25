// Mac 上网页要麦克风、摄像头时，先问系统给不给：系统不给，网页也要收到拒绝，不然它拿到的是没有声音的麦克风，什么提示都没有。

/** 系统权限里的名字（systemPreferences.askForMediaAccess 用的） */
export type SystemDevice = 'microphone' | 'camera'

/**
 * 网页要的这几样，系统是不是都给。ask 是 systemPreferences.askForMediaAccess：没问过的弹系统的框、等用户点；
 * 问过的不再弹，直接回原来的决定。有一样不给就算拒绝，后面的不再问（和浏览器一样，一起要的一起拒绝）。
 * 没说要哪样、或者问的时候出错，照旧放行，由系统自己拦
 */
export async function systemAllowsMedia(
  mediaTypes: readonly ('video' | 'audio')[] | undefined,
  ask: (device: SystemDevice) => Promise<boolean>,
): Promise<boolean> {
  const devices: SystemDevice[] = []
  if (mediaTypes?.includes('audio')) devices.push('microphone')
  if (mediaTypes?.includes('video')) devices.push('camera')
  try {
    for (const device of devices) if (!(await ask(device))) return false
  } catch {
    return true
  }
  return true
}
