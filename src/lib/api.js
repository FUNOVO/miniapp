/**
 * 后端接口封装。
 *
 * 基地址：优先 VITE_API_BASE（构建时注入），否则同源。
 * 开发时由 vite 的 proxy 转发 /api 到调度台，见 vite.config.js。
 *
 * 读者身份：学号 + 密码登录，成功后把令牌存本地，之后每个请求带
 * X-Reader-Token。令牌只是"这次登录的凭据"，丢了重新登录即可。
 */

const TOKEN_KEY = 'library-booking:token'
const USER_KEY = 'library-booking:user'

// 内存兜底：某些浏览器/隐私模式下 localStorage 会写不进去（配额为 0 或
// 直接抛异常）。此时如果只依赖 localStorage，令牌存不住，登录后路由守卫
// 会认为"没登录"又把你弹回登录页——表现为"登录了还在登录页"。
// 所以同时存一份在内存里，本次会话内始终可用。
let memoryToken = ''
let memoryUser = null

export const BASE = (import.meta.env.VITE_API_BASE || '').replace(/\/+$/, '')

export function getToken() {
  try {
    return localStorage.getItem(TOKEN_KEY) || memoryToken || ''
  } catch (error) {
    return memoryToken
  }
}

/** 返回是否真的存进了持久存储；调用方可用它提示"无法保存登录状态"。 */
export function setToken(token) {
  memoryToken = token || ''
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token)
    else localStorage.removeItem(TOKEN_KEY)
    return true
  } catch (error) {
    return false
  }
}

/** 本地缓存的读者资料（姓名/学号/手机号），仅用于界面回填。 */
export function getUser() {
  try {
    const raw = localStorage.getItem(USER_KEY)
    if (raw) return JSON.parse(raw)
  } catch (error) {
    /* 读不出来就用内存里的 */
  }
  return memoryUser
}

export function setUser(user) {
  memoryUser = user || null
  try {
    if (user) localStorage.setItem(USER_KEY, JSON.stringify(user))
    else localStorage.removeItem(USER_KEY)
  } catch (error) {
    /* 内存里已经有了，不影响本次使用 */
  }
}

export class ApiError extends Error {
  constructor(message, status, payload) {
    super(message)
    this.status = status
    this.payload = payload || {}
  }
}

// 会话失效时的统一出口：由 store 注册（通常跳到登录页）。
let onExpired = null
export function setExpiredHandler(fn) {
  onExpired = fn
}

/** 统一的请求入口；失败抛 ApiError，调用方用 message 直接提示即可。 */
export async function request(path, { method = 'GET', body, query, silentAuth = false } = {}) {
  let url = BASE + path
  if (query) {
    const params = new URLSearchParams()
    Object.entries(query).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== '') {
        params.append(key, value)
      }
    })
    const qs = params.toString()
    if (qs) url += (url.includes('?') ? '&' : '?') + qs
  }

  const headers = {}
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  const token = getToken()
  if (token) headers['X-Reader-Token'] = token

  let response
  try {
    response = await fetch(url, {
      method,
      headers,
      // 小程序只用 X-Reader-Token 认身份，不需要浏览器 Cookie。
      // 明确 omit 可以避免把同源调度台的管理员会话（vms_sid）带给读者接口，
      // 否则服务端会把你当成管理员，进而判成"不是读者"。
      credentials: 'omit',
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch (error) {
    throw new ApiError('连不上服务器，请检查网络', 0)
  }

  const type = response.headers.get('content-type') || ''
  const data = type.includes('json')
    ? await response.json()
    : { ok: response.ok, text: await response.text() }

  if (!response.ok || data.ok === false) {
    // 令牌失效：清掉本地登录态并通知上层跳登录页。
    // 受保护接口返回 401：登录状态已经不可用。
    // 两种情况都要把用户送回登录页：
    //   1) 失败的正是当前令牌（真过期）
    //   2) 本地令牌已被清空（别处已判定失效，这里只是残留请求）
    // 但如果是"已经换了新令牌、这是旧请求的迟到 401"，则忽略，不能清掉新登录。
    if (response.status === 401 && !silentAuth) {
      const current = getToken()
      if (current && current !== token) {
        throw new ApiError('这次请求用的登录信息已过期', 401, data)
      }
      setToken('')
      setUser(null)
      if (onExpired) onExpired()
      throw new ApiError('登录已过期，请重新登录', 401, data)
    }
    throw new ApiError(data.err || `请求失败（${response.status}）`, response.status, data)
  }
  return data
}

// ---------- 业务接口 ----------
export const api = {
  register: (payload) => request('/api/reader/register', {
    method: 'POST', body: payload, silentAuth: true }),
  login: (payload) => request('/api/reader/login', {
    method: 'POST', body: payload, silentAuth: true }),
  claim: (payload) => request('/api/reader/claim', {
    method: 'POST', body: payload, silentAuth: true }),
  logout: () => request('/api/reader/logout', { method: 'POST', body: {} }),
  me: (silent) => request('/api/reader/me', { silentAuth: !!silent }),
  updateProfile: (payload) => request('/api/reader/me', { method: 'PATCH', body: payload }),
  changePassword: (payload) => request('/api/reader/password', { method: 'PUT', body: payload }),
  meta: () => request('/api/reader/meta'),
  seats: (site, date) => request('/api/reader/seats', { query: { site, date } }),
  mine: () => request('/api/reader/reservations'),
  detail: (id) => request(`/api/reader/reservations/${id}`),
  create: (payload) => request('/api/reader/reservations', { method: 'POST', body: payload }),
  cancel: (id) => request(`/api/reader/reservations/${id}/cancel`, { method: 'POST', body: {} }),
  checkin: (seat) => request('/api/reader/checkin', { method: 'POST', body: { seat } }),
  announcements: () => request('/api/reader/announcements', { silentAuth: true }),
}
