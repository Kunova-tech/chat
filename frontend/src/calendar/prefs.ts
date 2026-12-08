import { useState } from 'react'
import { readStored, writeStored } from '../lib/storage'

const WEEKENDS_KEY = 'chat.calendar.showWeekends'
const DECLINED_KEY = 'chat.calendar.showDeclined'

/** 存在本机的开关：没存过就是开（true） */
function useStoredFlag(key: string): [boolean, (value: boolean) => void] {
  const [value, setValue] = useState(() => readStored(key) !== '0')
  return [
    value,
    (next) => {
      setValue(next)
      writeStored(key, next ? '1' : '0')
    },
  ]
}

/** 日历左边的两个开关：显示周末、显示已拒绝的事件。按设备存，默认都显示 */
export function useCalendarPrefs() {
  const [showWeekends, setShowWeekends] = useStoredFlag(WEEKENDS_KEY)
  const [showDeclined, setShowDeclined] = useStoredFlag(DECLINED_KEY)
  return { showWeekends, setShowWeekends, showDeclined, setShowDeclined }
}
