const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

export function pad2(value) {
  return String(value).padStart(2, '0')
}

export function todayISO() {
  const now = new Date()
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`
}

export function dateFromISO(iso) {
  const [year, month, day] = iso.split('-').map(Number)
  return new Date(year, month - 1, day)
}

export function addDays(iso, days) {
  const base = dateFromISO(iso)
  base.setDate(base.getDate() + days)
  return `${base.getFullYear()}-${pad2(base.getMonth() + 1)}-${pad2(base.getDate())}`
}

export function weekdayCN(iso) {
  return WEEKDAYS[dateFromISO(iso).getDay()]
}

export function dayOf(iso) {
  return pad2(dateFromISO(iso).getDate())
}

export function monthOf(iso) {
  return pad2(dateFromISO(iso).getMonth() + 1)
}

/** 给日期横条用的最近几天。 */
export function dateList(count = 7) {
  const today = todayISO()
  return Array.from({ length: count }, (_, offset) => {
    const date = addDays(today, offset)
    return {
      date,
      offset,
      day: dayOf(date),
      month: monthOf(date),
      weekday: offset === 0 ? '今天' : offset === 1 ? '明天' : weekdayCN(date),
    }
  })
}

export function minutesOf(hhmm) {
  const [hour, minute] = String(hhmm).split(':').map(Number)
  return hour * 60 + minute
}

export function nowMinutes() {
  const now = new Date()
  return now.getHours() * 60 + now.getMinutes()
}

/** 当天这个时段是否已经结束（过去日期整天视为已结束）。 */
export function slotEnded(date, slot) {
  const today = todayISO()
  if (date < today) return true
  if (date > today) return false
  return minutesOf(slot.end) <= nowMinutes()
}

export function formatDayCN(iso) {
  return `${Number(monthOf(iso))} 月 ${Number(dayOf(iso))} 日 ${weekdayCN(iso)}`
}

export function formatTimeRange(start, end) {
  return `${start} — ${end}`
}

/** "2026-12-09" + "14:00" → 本地时间戳 */
export function toTimestamp(date, hhmm) {
  return new Date(`${date}T${hhmm}:00`).getTime()
}
