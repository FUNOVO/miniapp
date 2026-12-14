/**
 * 公告弹窗的"我知道了 / 不再弹出"状态。
 *
 * - 「我知道了」只关掉本次，下次进首页还会再弹；
 * - 「我知道了，且后续不再弹出本次公告」把 id 记到 localStorage，永久跳过。
 * - 同一次小程序会话（不刷新页面）里只弹一次，避免从选座页返回首页就反复弹。
 */
const SUPPRESS_KEY = 'library-booking:notice-suppressed'

let shownThisSession = false

export function suppressedIds() {
  try {
    const raw = localStorage.getItem(SUPPRESS_KEY)
    const list = raw ? JSON.parse(raw) : []
    return Array.isArray(list) ? list.map(String) : []
  } catch (error) {
    return []
  }
}

export function suppressNotice(id) {
  try {
    const set = new Set(suppressedIds())
    set.add(String(id))
    localStorage.setItem(SUPPRESS_KEY, JSON.stringify([...set]))
  } catch (error) {
    /* 隐私模式写不进去就只影响"不再弹出"，不影响关闭弹窗 */
  }
}

/** 返回本次是否应该弹出，并标记本次会话已经弹过。 */
export function shouldPopup(items) {
  if (!items.length || shownThisSession) return false
  const suppressed = new Set(suppressedIds())
  if (items.every((item) => suppressed.has(String(item.id)))) return false
  shownThisSession = true
  return true
}

/** 退出登录/切换账号时调用，让下次进入重新判断。 */
export function resetPopupSession() {
  shownThisSession = false
}
