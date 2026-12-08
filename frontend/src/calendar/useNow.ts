import { useEffect, useState } from 'react'

/** 现在的时刻（毫秒），每隔一会儿刷新一次：红色的「现在」线、「加入」按钮出现的时机都靠它 */
export function useNow(intervalMs = 30_000) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), intervalMs)
    return () => window.clearInterval(timer)
  }, [intervalMs])
  return now
}
