/**
 * 服务器时间。编辑、撤回的时限按服务器时间算，用户电脑的钟可能不准（快几分钟、时区设错），
 * 所以记下每次接口响应头里的 Date 和本机时间差多少，判断时用「本机时间 + 差值」。
 * Date 只精确到秒，再加上网络延迟，误差一两秒；真到了边上由服务器说了算（409）。
 */
let offsetMs = 0

/** api 客户端每收到一个响应调一次 */
export function noteServerDate(header: string | null) {
  if (!header) return
  const server = Date.parse(header)
  if (!Number.isNaN(server)) offsetMs = server - Date.now()
}

export function serverNow() {
  return Date.now() + offsetMs
}

/** 截止时间过了没有。undefined（旧数据没有这个字段）和 null（不限时）都算没过 */
export function passed(deadline: string | null | undefined) {
  return deadline != null && serverNow() > Date.parse(deadline)
}

/** 测试用 */
export function resetServerClock() {
  offsetMs = 0
}
