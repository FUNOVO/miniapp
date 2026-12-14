/**
 * 静态展示数据。
 *
 * 注意：区域（阅览区）和座位**不在这里**了——它们由调度台管理，
 * 读者端启动时从 /api/reader/meta 拉取，见 stores/booking.js 的 areas。
 * 这里只保留时段和公告这类与座位无关的配置。
 */

export const SLOTS = [
  { id: 's1', start: '08:00', end: '10:00' },
  { id: 's2', start: '10:00', end: '12:00' },
  { id: 's3', start: '13:00', end: '15:00' },
  { id: 's4', start: '15:00', end: '17:00' },
  { id: 's5', start: '17:00', end: '19:00' },
  { id: 's6', start: '19:00', end: '21:00' },
]

export const ANNOUNCEMENTS = [
  {
    title: '期末周延长开放',
    text: '自习区、静音区开放至 23:00，请合理安排学习时间。',
  },
  {
    title: '请勿长时间占座',
    text: '离开超过 30 分钟，座位将释放给其他读者使用。',
  },
  {
    title: '到馆记得签到',
    text: '开始前 30 分钟内可扫码签到，长时间未到馆座位可能被释放。',
  },
]

export function slotById(id) {
  return SLOTS.find((slot) => slot.id === id) || null
}
