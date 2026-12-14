import { computed, reactive } from 'vue'
import { api, getToken, getUser, setToken, setUser, setExpiredHandler } from '../lib/api'
import { SLOTS } from '../data/library'
import { toTimestamp } from '../lib/time'

/**
 * 预约状态：区域、座位、预约全部来自后端（调度台管理），本地只做内存缓存。
 *
 * 身份 = 学号 + 密码登录后拿到的令牌（存本地），随每个请求发送。
 * 未登录时只能浏览座位，预约/我的预约需要登录。
 */

const SEAT_COLUMNS = 6

export const store = reactive({
  user: getUser(),
  reader: null,
  reservations: [],
  /** 后端返回的原始区域数据 */
  sites: [],
  /** 渲染用的区域列表，由 sites 派生 */
  areas: [],
  /** { 座位号: [{start,end}] }，按场所缓存 */
  busyBySite: {},
  busyDate: '',
  columns: SEAT_COLUMNS,
  loading: false,
  loaded: false,
  error: '',
  /** 后台发布的公告：首页/选座页滚动栏与首屏弹窗都用它 */
  announcements: [],
})

/** 本地有登录令牌就算已登录。 */
export function isLoggedIn() {
  return !!getToken()
}

function applyReader(reader) {
  const user = {
    name: reader.name,
    studentId: reader.card_no,
    phone: reader.phone || '',
  }
  store.user = user
  store.reader = reader
  setUser(user)
  return reader
}

function clearSession() {
  setToken('')
  setUser(null)
  store.user = null
  store.reader = null
  store.reservations = []
  store.busyBySite = {}
  // 日期标记也清掉，换账号后一定重新拉一次占用，避免复用上一个人的缓存
  store.busyDate = ''
}

// ---------- 区域 / 座位（从后端构建） ----------
function shortName(name) {
  const tail = String(name || '').split('·').pop().trim()
  return tail || String(name || '')
}

/**
 * 从座位号里取出编号用于显示。
 *
 * 调度台允许自由填桌号（如 A01、B12、1F A1、阅览室-03），所以不能假设
 * "前缀+数字" 的格式，否则取不到数字就会变成 NaN（座位图上显示 NaN）。
 * 规则：取最后一段连续数字；一个数字都没有就按顺序号兜底。
 */
function seatNo(code, fallback = 0) {
  const text = String(code == null ? '' : code)
  const found = text.match(/\d+/g)
  if (found && found.length) {
    const value = Number(found[found.length - 1])
    if (Number.isFinite(value)) return value
  }
  const index = Number(fallback)
  return Number.isFinite(index) ? index : 0
}

const ICONS = ['book', 'bolt', 'shield', 'book']
const TONES = ['', 'b', 'c', '']

function buildArea(site, index) {
  const seats = (site.seats || []).map((seat, i) => ({
    id: seat.code,
    no: seatNo(seat.code, i + 1),
    label: seat.label || '',
    power: !!seat.power,
  }))
  // 只保证「不出现 NaN」，不重排编号——否则 A02 会显示成 03，与桌号对不上
  const seen = new Set()
  let hasDuplicate = false
  seats.forEach((seat) => {
    if (seen.has(seat.no)) hasDuplicate = true
    seen.add(seat.no)
  })
  seats.sort((a, b) => a.no - b.no)
  return {
    // 用场所名当 id：调度台里改名会同步到这里，不会出现悬空引用
    id: site.name,
    name: site.name,
    short: shortName(site.name),
    floor: site.floor || '',
    desc: site.summary || '',
    // 编号有重复时，座位图上加上桌号本身以便区分（如「1F A1」）
    showCode: hasDuplicate,
    // 调度台没有图标字段，按顺序给一个兜底图标
    icon: ICONS[index % ICONS.length],
    tone: TONES[index % TONES.length],
    seats,
    rows: Math.ceil(seats.length / SEAT_COLUMNS),
    columns: SEAT_COLUMNS,
  }
}

function applySites(sites) {
  store.sites = sites || []
  store.areas = store.sites
    .map((site, index) => buildArea(site, index))
    .filter((area) => area.seats.length > 0)
}

export function areaById(id) {
  return store.areas.find((area) => area.id === id) || null
}

export function firstArea() {
  return store.areas[0] || null
}

export const totalSeats = computed(() =>
  store.areas.reduce((sum, area) => sum + area.seats.length, 0),
)

// ---------- 身份 ----------
function finishAuth(data) {
  setToken(data.token)
  applyReader(data.reader)
  return data.reader
}

/** 注册：学号 + 姓名 + 密码。成功后直接登录。 */
export async function register({ cardNo, name, phone, password }) {
  const data = await api.register({
    card_no: cardNo, name, phone: phone || '', password,
  })
  return finishAuth(data)
}

/** 登录：学号 + 密码。 */
export async function login({ cardNo, password }) {
  const data = await api.login({ card_no: cardNo, password })
  return finishAuth(data)
}

/** 老账号（还没设密码）首次设置密码。 */
export async function claim({ cardNo, name, password }) {
  const data = await api.claim({ card_no: cardNo, name, password })
  return finishAuth(data)
}

export async function logout() {
  try {
    if (isLoggedIn()) await api.logout()
  } catch (error) {
    /* 令牌可能已失效，本地照样清掉 */
  }
  clearSession()
}

/** 改自己的姓名/手机号。 */
export async function updateProfile({ name, phone }) {
  const data = await api.updateProfile({ name, phone })
  return applyReader(data.reader)
}

export async function changePassword({ old, next }) {
  await api.changePassword({ old, new: next })
}

/** 页面刷新时用本地令牌换回最新资料；令牌失效会触发跳登录。 */
export async function restoreSession() {
  const usedToken = getToken()
  if (!usedToken) {
    // 没登录：只清资料缓存，不要动其它状态
    store.user = null
    store.reader = null
    setUser(null)
    return null
  }
  try {
    // silent：启动校验失败时不触发"跳登录页"，交给路由守卫统一处理，
    // 否则会和守卫的跳转撞在一起
    const data = await api.me(true)
    // 请求期间用户可能已经重新登录（换了新令牌），别用旧结果覆盖新身份
    if (getToken() !== usedToken) return store.user
    return applyReader(data.reader)
  } catch (error) {
    if (error.status === 401) {
      // 关键：只有当令牌没有被换过时才清空。
      // 否则"启动时的旧令牌校验"会在用户刚登录成功后返回 401，
      // 把新令牌清掉，导致登录成功却仍被踢回登录页。
      if (getToken() === usedToken) clearSession()
      return store.user
    }
    return store.user
  }
}

// 会话恢复只做一次，且要能被路由守卫 await 到——
// 否则守卫可能在"旧令牌还没校验完"时放行受保护页面，进去后立刻 401。
let sessionPromise = null
export function ensureSessionRestored() {
  if (!sessionPromise) sessionPromise = restoreSession()
  return sessionPromise
}

// 任何请求遇到 401 都会走到这里
setExpiredHandler(() => {
  clearSession()
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('reader-expired'))
  }
})

// ---------- 数据加载 ----------
export async function loadMeta() {
  try {
    const data = await api.meta()
    applySites(data.sites)
    store.error = ''
  } catch (error) {
    store.error = error.message
  }
  return store.areas
}

/** 公告：后台发布、当前时间窗口内生效的那些；失败就当作没有公告。 */
export async function loadAnnouncements() {
  try {
    const data = await api.announcements()
    store.announcements = data.announcements || []
  } catch (error) {
    store.announcements = []
  }
  return store.announcements
}

/** 拉取"我的预约"。身份随请求头走，没有令牌，也就没有失效问题。 */
export async function loadMine() {
  if (!isLoggedIn()) {
    store.reservations = []
    store.loaded = true
    return []
  }
  try {
    const data = await api.mine()
    store.reservations = (data.reservations || []).map(toView)
    store.loaded = true
    store.error = ''
    if (!store.reader) {
      try {
        const me = await api.me()
        store.reader = me.reader
      } catch (error) {
        /* 身份信息还没同步过来，不影响列表 */
      }
    }
  } catch (error) {
    store.error = error.message
    store.reservations = []
  }
  return store.reservations
}

/** 查询某场所某天的占用，按场所缓存在 busyBySite。 */
export async function loadSeats(site, date) {
  if (!site) return {}
  store.loading = true
  try {
    const data = await api.seats(site, date)
    if (store.busyDate !== date) {
      store.busyBySite = {}
      store.busyDate = date
    }
    store.busyBySite = { ...store.busyBySite, [site]: data.busy || {} }
    store.error = ''
    return data.busy || {}
  } catch (error) {
    store.error = error.message
    return {}
  } finally {
    store.loading = false
  }
}

/** 拉取全部区域的占用（首页统计用）。 */
export async function loadAllSeats(date) {
  if (store.busyDate !== date) {
    store.busyBySite = {}
    store.busyDate = date
  }
  const names = store.areas.map((area) => area.name)
  await Promise.all(names.map((name) => loadSeats(name, date)))
}

// ---------- 后端行 → 视图需要的形状 ----------
function slotList(start, end) {
  return SLOTS.filter((slot) => start < slot.end && slot.start < end).map((s) => s.id)
}

function toView(row) {
  const area = areaById(row.site || '')
  return {
    id: row.id,
    seatId: row.code,
    seatNo: seatNo(row.code),
    // 场所可能在预约之后被改名/删除，此时仍然显示预约里记录的名字
    areaId: area ? area.id : (row.site || ''),
    areaName: row.site || (area ? area.name : ''),
    floor: area ? area.floor : '',
    date: row.date,
    start: row.start,
    end: row.end,
    slots: slotList(row.start, row.end),
    userName: row.name,
    studentId: row.no,
    phone: row.phone,
    status: row.status === 'cancelled' ? 'cancelled'
      : row.status === 'done' ? 'done' : 'upcoming',
    phase: row.phase,
    checkedIn: !!row.checked_in_at,
    checkedInAt: (row.checked_in_at || 0) * 1000,
    createdAt: (row.created_at || 0) * 1000,
    _row: row,
  }
}

// ---------- 座位占用 ----------
/** 传入时段对象或时段 id 都可以。areaId 就是场所名。 */
export function isSeatTaken(areaId, seatId, date, slotOrId) {
  const slot = typeof slotOrId === 'string'
    ? SLOTS.find((s) => s.id === slotOrId)
    : slotOrId
  if (!slot) return false
  const start = slot.start
  const end = slot.end
  const busy = (store.busyBySite[areaId] || {})[seatId]
  if (Array.isArray(busy) && busy.some((seg) => start < seg.end && seg.start < end)) {
    return true
  }
  return store.reservations.some(
    (item) =>
      item.status !== 'cancelled' &&
      item.areaName === areaId &&
      item.seatId === seatId &&
      item.date === date &&
      start < item.end &&
      item.start < end,
  )
}

// ---------- 预约操作 ----------
/**
 * 从本地占用表里删掉某一段（座位 × 时间段）。
 *
 * 预约成功时会把这一段乐观地写进 busyBySite（让座位图立刻变灰），
 * 取消时**必须**同步删掉，否则本地会一直认为这个座位被占着：
 * 调度台已经显示空闲，小程序却还是点不动这个座位。
 */
function dropBusySegment(site, seatId, start, end) {
  const map = store.busyBySite[site]
  if (!map || !Array.isArray(map[seatId])) return
  const rest = map[seatId].filter(
    (seg) => !(seg.start === start && seg.end === end),
  )
  store.busyBySite = {
    ...store.busyBySite,
    [site]: { ...map, [seatId]: rest },
  }
}

export async function createReservation(input) {
  const payload = {
    code: input.seatId || input.code,
    name: input.userName || (store.user && store.user.name) || '',
    no: input.studentId || (store.user && store.user.studentId) || '',
    phone: input.phone || (store.user && store.user.phone) || '',
    date: input.date,
    start: input.start,
    end: input.end,
  }
  // 预约人由登录令牌决定；这里带上姓名/手机号只是为了屏上显示
  const data = await api.create(payload)
  const view = toView(data.reservation)
  store.reservations.unshift(view)
  const site = view.areaName
  const busy = (store.busyBySite[site] || {})[view.seatId] || []
  store.busyBySite = {
    ...store.busyBySite,
    [site]: {
      ...(store.busyBySite[site] || {}),
      [view.seatId]: busy.concat([{ start: view.start, end: view.end }]),
    },
  }
  return view
}

export function getReservation(id) {
  return store.reservations.find((item) => String(item.id) === String(id)) || null
}

export async function cancelReservation(id) {
  const data = await api.cancel(id)
  const view = toView(data.reservation)
  const index = store.reservations.findIndex((item) => String(item.id) === String(id))
  if (index >= 0) store.reservations.splice(index, 1, view)

  // 1) 先把本地这段占用摘掉，座位图立刻恢复可选
  dropBusySegment(view.areaName, view.seatId, view.start, view.end)

  // 2) 再以服务端为准拉一次占用，避免和别处的增删对不上
  if (view.areaName && view.date) {
    try {
      await loadSeats(view.areaName, view.date)
    } catch (error) {
      /* 拉不到就先用本地结果，不阻塞取消流程 */
    }
  }
  return view
}

/** 扫码/点按钮签到：由服务端校验本人、桌位和时间窗口，成功后回填本地。 */
export async function checkInReservation(seat) {
  const data = await api.checkin(seat)
  const view = toView(data.reservation)
  const index = store.reservations.findIndex((item) => String(item.id) === String(view.id))
  if (index >= 0) store.reservations.splice(index, 1, view)
  else store.reservations.unshift(view)
  return view
}

export function clearReservations() {
  store.reservations.splice(0, store.reservations.length)
}

// ---------- 派生状态 ----------
export function phaseOf(reservation) {
  if (!reservation) return 'done'
  if (reservation.status === 'cancelled') return 'cancelled'
  if (reservation.status === 'done') return 'done'
  return Date.now() >= toTimestamp(reservation.date, reservation.end)
    ? 'done'
    : 'upcoming'
}

export function isOngoing(reservation) {
  if (!reservation || phaseOf(reservation) !== 'upcoming') return false
  return Date.now() >= toTimestamp(reservation.date, reservation.start)
}

export function userStats() {
  const list = store.reservations
  return {
    upcoming: list.filter((item) => phaseOf(item) === 'upcoming').length,
    total: list.filter((item) => item.status !== 'cancelled').length,
    checkedIn: list.filter((item) => item.checkedIn).length,
  }
}
