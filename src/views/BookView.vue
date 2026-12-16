<script setup>
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import TopBar from '../components/TopBar.vue'
import AppIcon from '../components/AppIcon.vue'
import NoticeBar from '../components/NoticeBar.vue'
import SeatMap from '../components/SeatMap.vue'
import BottomSheet from '../components/BottomSheet.vue'
import { SLOTS } from '../data/library'
import {
  areaById, createReservation, firstArea, isLoggedIn, isSeatTaken,
  loadAnnouncements, loadMeta, loadSeats, store,
} from '../stores/booking'
import { dateList, formatDayCN, slotEnded } from '../lib/time'
import { showToast } from '../lib/toast'

const route = useRoute()
const router = useRouter()

const dates = dateList(7)
const today = dates[0].date
const firstUsable = SLOTS.find((slot) => !slotEnded(today, slot))
const queryArea = String(route.query.area || '')

// 桌位上的二维码可以带座位号：/miniapp/#/book?seat=A01
// 兼容两种写法：参数在 # 后面（路由 query），或在 # 前面（location.search）
function normalizeSeat(value) {
  return String(value || '').trim().toLowerCase()
}

function readSeatParam() {
  const fromQuery = route.query.seat || route.query.table
  const raw = Array.isArray(fromQuery) ? fromQuery[0] : fromQuery
  if (raw) return normalizeSeat(raw)
  if (typeof window !== 'undefined') {
    const search = new URLSearchParams(window.location.search)
    return normalizeSeat(search.get('seat') || search.get('table') || '')
  }
  return ''
}

const querySeat = readSeatParam()

// 读完之后把 # 前面的 ?seat= 清掉，否则之后每次回首页都会被再次重定向到选座页
if (typeof window !== 'undefined' && window.location.search) {
  const params = new URLSearchParams(window.location.search)
  if (params.has('seat') || params.has('table')) {
    params.delete('seat')
    params.delete('table')
    const rest = params.toString()
    window.history.replaceState(
      null,
      '',
      window.location.pathname + (rest ? `?${rest}` : '') + window.location.hash,
    )
  }
}

// 区域来自后端，首屏可能还没加载完，先留空
const state = reactive({
  date: firstUsable ? today : dates[1].date,
  areaId: '',
  slots: [firstUsable ? firstUsable.id : SLOTS[0].id],
  seatId: '',
})

const area = computed(() => areaById(state.areaId) || firstArea() || {
  id: '', name: '', short: '', floor: '', desc: '', seats: [], columns: 6,
})
const seats = computed(() => area.value.seats || [])

// 座位占用来自后端：切换区域或日期时重新拉一次
const seatLoading = ref(false)
async function refreshSeats() {
  if (!area.value.name) return
  seatLoading.value = true
  try {
    await loadSeats(area.value.name, state.date)
  } finally {
    seatLoading.value = false
  }
}
watch([() => area.value.name, () => state.date], refreshSeats, { immediate: true })
onMounted(() => {
  loadMeta()
  loadAnnouncements()
})

// 区域加载完 / 区域被调度台删掉时，纠正当前选中项
function applySeatQuery(seatKey) {
  const key = normalizeSeat(seatKey)
  if (!key) return false
  for (const item of store.areas) {
    const seat = (item.seats || []).find((one) => normalizeSeat(one.id) === key)
    if (!seat) continue
    state.areaId = item.id
    state.seatId = seat.id
    return true
  }
  return false
}

let seatApplied = false
watch(
  () => store.areas.map((item) => item.id).join(','),
  () => {
    if (!store.areas.length) return
    // 扫码进来：按座位号找到它所属区域并直接选中
    if (querySeat && !seatApplied) {
      seatApplied = true
      if (applySeatQuery(querySeat)) {
        showToast(`已选中 ${state.seatId} 号座`)
        return
      }
      showToast('没有找到该座位，请手动选择')
    }
    if (!areaById(state.areaId)) {
      state.areaId = areaById(queryArea) ? queryArea : store.areas[0].id
      state.seatId = ''
    }
  },
  { immediate: true },
)

// 页面内再点带 seat 参数的新链接时（组件不再重建），也要重新选座
watch(
  () => route.query.seat || route.query.table || '',
  (value) => {
    const raw = Array.isArray(value) ? value[0] : value
    if (raw && applySeatQuery(raw)) {
      showToast(`已选中 ${state.seatId} 号座`)
    }
  },
)

function statusOf(seat) {
  const busy = state.slots.some((slotId) =>
    isSeatTaken(area.value.id, seat.id, state.date, slotId),
  )
  return busy ? 'busy' : 'free'
}

const freeCount = computed(() => seats.value.filter((seat) => statusOf(seat) === 'free').length)

const selectedSlots = computed(() => SLOTS.filter((slot) => state.slots.includes(slot.id)))
const startTime = computed(() => selectedSlots.value[0]?.start || '')
const endTime = computed(() => selectedSlots.value[selectedSlots.value.length - 1]?.end || '')
const selectedSeat = computed(
  () => seats.value.find((seat) => seat.id === state.seatId) || null,
)

const rangeText = computed(() =>
  startTime.value ? `${startTime.value} — ${endTime.value}` : '请选择时段',
)
const seatText = computed(() =>
  selectedSeat.value ? `${selectedSeat.value.id} 号座` : '尚未选择座位',
)

function isSlotEnded(slot) {
  return slotEnded(state.date, slot)
}

function toggleSlot(slot) {
  if (isSlotEnded(slot)) return
  const index = SLOTS.findIndex((item) => item.id === slot.id)
  const picked = state.slots
    .map((id) => SLOTS.findIndex((item) => item.id === id))
    .sort((a, b) => a - b)

  const next = picked.includes(index)
    ? picked.filter((value) => value !== index)
    : [...picked, index].sort((a, b) => a - b)

  if (next.length && next[next.length - 1] - next[0] + 1 !== next.length) {
    showToast('请选择连续的时段')
    return
  }
  state.slots = next.map((value) => SLOTS[value].id)
}

function selectArea(id) {
  if (state.areaId === id) return
  state.areaId = id
  state.seatId = ''
}

function pickSeat(seat) {
  state.seatId = state.seatId === seat.id ? '' : seat.id
}

watch(
  () => state.date,
  () => {
    state.slots = state.slots.filter((id) => {
      const slot = SLOTS.find((item) => item.id === id)
      return slot && !slotEnded(state.date, slot)
    })
    if (!state.slots.length) {
      const next = SLOTS.find((slot) => !slotEnded(state.date, slot))
      if (next) state.slots = [next.id]
    }
    state.seatId = ''
  },
)

watch(
  () => state.slots.join(','),
  () => {
    if (!state.seatId) return
    const seat = seats.value.find((item) => item.id === state.seatId)
    if (!seat || statusOf(seat) === 'busy') {
      state.seatId = ''
      showToast('该座位在所选时段已不可用')
    }
  },
)

// 扫码预选的座位可能是占用状态：占用数据拉回来后要复核一次
function revalidateSeat() {
  if (!state.seatId) return
  const seat = seats.value.find((item) => item.id === state.seatId)
  if (!seat || statusOf(seat) === 'busy') {
    state.seatId = ''
    showToast('该座位在所选时段已不可用')
  }
}
watch(() => store.busyBySite, revalidateSeat)
watch(seatLoading, (loading) => {
  if (!loading) revalidateSeat()
})

const sheetOpen = ref(false)
const form = reactive({
  phone: store.user?.phone || '',
})

function openConfirm() {
  if (!state.slots.length) {
    showToast('请先选择时间段')
    return
  }
  if (!state.seatId) {
    showToast('请选择一个座位')
    return
  }
  const pickedSeat = seats.value.find((item) => item.id === state.seatId)
  if (!pickedSeat || statusOf(pickedSeat) === 'busy') {
    state.seatId = ''
    showToast('该座位在所选时段已不可用')
    return
  }
  // 预约人由账号决定，未登录先去登录
  if (!isLoggedIn()) {
    router.push({ name: 'login', query: { redirect: route.fullPath } })
    return
  }
  form.phone = store.user?.phone || form.phone
  sheetOpen.value = true
}

const submitBusy = ref(false)

async function submit() {
  const phone = form.phone.trim()
  if (phone && !/^1\d{10}$/.test(phone)) {
    showToast('手机号格式不正确（11 位，以 1 开头）')
    return
  }
  if (submitBusy.value) return
  submitBusy.value = true

  try {
    const reservation = await createReservation({
      areaId: area.value.id,
      areaName: area.value.name,
      floor: area.value.floor,
      seatId: state.seatId,
      seatNo: selectedSeat.value.no,
      date: state.date,
      slots: [...state.slots],
      start: startTime.value,
      end: endTime.value,
      userName: store.user?.name || '',
      studentId: store.user?.studentId || '',
      phone,
    })

    sheetOpen.value = false
    showToast('预约成功，请按时到馆')
    refreshSeats()
    router.push({ name: 'detail', params: { id: reservation.id } })
  } catch (error) {
    showToast(error.message || '预约失败')
    // 被服务端拒绝（例如座位已被占）说明本地座位图是旧的，拉一次真实占用
    refreshSeats()
  } finally {
    submitBusy.value = false
  }
}
</script>

<template>
  <div class="page book">
    <TopBar title="预约座位" sub="选择日期、时段与座位">
      <router-link class="text-btn" to="/mine">我的预约</router-link>
    </TopBar>

    <NoticeBar :items="store.announcements" />

    <div class="book-body">
      <section class="panel">
        <div class="panel-head">
          <h2>选择日期</h2>
          <span class="hint">可预约未来 7 天</span>
        </div>
        <div class="date-strip">
          <button
            v-for="item in dates"
            :key="item.date"
            type="button"
            class="date-chip"
            :class="{ active: item.date === state.date }"
            @click="state.date = item.date"
          >
            <span class="dw">{{ item.weekday }}</span>
            <b>{{ item.day }}</b>
            <small>{{ item.month }} 月</small>
          </button>
        </div>
      </section>

      <section class="panel">
        <div class="panel-head">
          <h2>选择区域</h2>
          <span class="hint">{{ area.floor }} · {{ area.desc }}</span>
        </div>
        <div v-if="store.areas.length" class="area-tabs">
          <button
            v-for="item in store.areas"
            :key="item.id"
            type="button"
            class="area-tab"
            :class="{ active: item.id === state.areaId }"
            @click="selectArea(item.id)"
          >
            <b>{{ item.short }}</b>
            <span>{{ item.floor }}</span>
          </button>
        </div>
        <p v-else class="area-empty">
          {{ store.error || '后台还没有可预约的区域，请联系管理员在图书馆预约管理系统中添加场所与座位。' }}
        </p>
      </section>

      <section class="panel">
        <div class="panel-head">
          <h2>选择时段</h2>
          <span class="hint">支持连选</span>
        </div>
        <div class="slot-grid">
          <button
            v-for="slot in SLOTS"
            :key="slot.id"
            type="button"
            class="slot"
            :class="{
              picked: state.slots.includes(slot.id),
              disabled: isSlotEnded(slot),
            }"
            :disabled="isSlotEnded(slot)"
            @click="toggleSlot(slot)"
          >
            <span class="slot-range">{{ slot.start }} - {{ slot.end }}</span>
            <small class="slot-state">
              {{ isSlotEnded(slot) ? '已过时' : state.slots.includes(slot.id) ? '已选择' : '可预约' }}
            </small>
          </button>
        </div>
      </section>

      <section class="panel seat-panel">
        <div class="panel-head">
          <h2>{{ area.short }} · {{ area.floor }}</h2>
          <span class="hint">{{ freeCount }} / {{ seats.length }} 空闲</span>
        </div>
        <div class="legend">
          <span><i class="lg free" />可预约</span>
          <span><i class="lg busy" />已占用</span>
          <span><i class="lg picked" />已选择</span>
        </div>
        <SeatMap
          v-if="seats.length"
          :seats="seats"
          :selected="state.seatId"
          :status-of="statusOf"
          :columns="area.columns || 6"
          :show-code="!!area.showCode"
          @pick="pickSeat"
        />
        <p v-else class="seat-note">这个区域还没有座位。</p>
        <p class="seat-note">
          <i class="pdot" aria-hidden="true"></i> 右上角橙点表示该座位带电源插座
        </p>
      </section>
    </div>

    <div class="book-bar">
      <div class="bar-text">
        <strong>{{ rangeText }}</strong>
        <small>{{ seatText }}</small>
      </div>
      <button class="btn btn-primary bar-btn" type="button" @click="openConfirm">
        下一步
      </button>
    </div>

    <BottomSheet v-model="sheetOpen" title="确认预约">
      <div class="confirm-summary">
        <div class="cs-seat">
          <AppIcon name="seat" :size="18" />
          <b>{{ selectedSeat ? selectedSeat.id : '' }}</b>
          <span>{{ area.name }}</span>
        </div>
        <div class="cs-rows">
          <div>
            <span>日期</span>
            <strong>{{ formatDayCN(state.date) }}</strong>
          </div>
          <div>
            <span>时段</span>
            <strong>{{ rangeText }}</strong>
          </div>
        </div>
      </div>

      <div class="form">
        <div class="field">
          <span>预约人</span>
          <div class="who-row">
            <b>{{ store.user?.name || '' }}</b>
            <span class="muted">学号 {{ store.user?.studentId || '' }}</span>
          </div>
        </div>
        <label class="field">
          <span>手机号（选填）</span>
          <input
            v-model="form.phone"
            inputmode="tel"
            maxlength="11"
            placeholder="用于接收预约提醒"
          />
        </label>
      </div>

      <p class="confirm-tip">
        <AppIcon name="info" :size="14" />
        预约成功后请在开始前 30 分钟内到馆扫码签到。
      </p>

      <button class="btn btn-primary btn-block" type="button" :disabled="submitBusy" @click="submit">
        {{ submitBusy ? '提交中…' : '确认预约' }}
      </button>
    </BottomSheet>
  </div>
</template>

<style scoped>
.book-body {
  padding: 12px 16px 0;
}

.panel {
  padding: 14px 14px 16px;
  margin-bottom: 12px;
  background: var(--surface);
  border-radius: var(--radius);
  box-shadow: var(--shadow);
}

.panel-head {
  display: flex;
  gap: 10px;
  align-items: baseline;
  justify-content: space-between;
  margin-bottom: 10px;
}

.panel-head h2 {
  font-size: 14px;
  font-weight: 700;
}

.hint {
  overflow: hidden;
  font-size: 11px;
  color: var(--muted);
  white-space: nowrap;
  text-overflow: ellipsis;
}

.date-strip {
  display: flex;
  gap: 8px;
  padding-bottom: 2px;
  overflow-x: auto;
  scrollbar-width: none;
}

.date-strip::-webkit-scrollbar {
  display: none;
}

.date-chip {
  display: flex;
  flex: none;
  flex-direction: column;
  gap: 1px;
  align-items: center;
  width: 56px;
  padding: 8px 0 7px;
  color: var(--ink-2);
  background: #f7faf8;
  border: 1px solid #e8eeea;
  border-radius: 12px;
  transition: 0.16s ease;
}

.date-chip .dw {
  font-size: 10px;
  color: var(--muted);
}

.date-chip b {
  font-size: 18px;
  line-height: 1.2;
}

.date-chip small {
  font-size: 9px;
  color: var(--muted);
}

.date-chip.active {
  color: #fff;
  background: var(--primary);
  border-color: var(--primary);
  box-shadow: 0 6px 14px rgba(15, 118, 110, 0.22);
}

.date-chip.active .dw,
.date-chip.active small {
  color: rgba(255, 255, 255, 0.78);
}

.area-tabs {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(88px, 1fr));
  gap: 8px;
}

.area-empty {
  margin: 4px 0 0;
  font-size: 12.5px;
  line-height: 1.6;
  color: #7b8a83;
}

.area-tab {
  display: flex;
  flex-direction: column;
  gap: 2px;
  align-items: center;
  padding: 10px 6px;
  background: #fafbfa;
  border: 1px solid var(--line);
  border-radius: 12px;
  transition: 0.16s ease;
}

.area-tab b {
  font-size: 12px;
  font-weight: 600;
}

.area-tab span {
  font-size: 10px;
  color: var(--muted);
}

.area-tab.active {
  background: var(--primary-soft);
  border-color: var(--primary);
}

.area-tab.active b {
  color: var(--primary-dark);
}

.area-tab.active span {
  color: var(--primary);
}

.slot-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 8px;
}

.slot {
  display: flex;
  flex-direction: column;
  gap: 2px;
  align-items: flex-start;
  padding: 10px 12px;
  text-align: left;
  background: #fafbfa;
  border: 1px solid var(--line);
  border-radius: 12px;
  transition: 0.16s ease;
}

.slot-range {
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.2px;
}

.slot-state {
  font-size: 10px;
  color: var(--muted);
}

.slot.picked {
  background: var(--primary-soft);
  border-color: var(--primary);
}

.slot.picked .slot-range,
.slot.picked .slot-state {
  color: var(--primary-dark);
}

.slot.disabled {
  color: #b6c0ba;
  background: #f4f6f4;
  border-color: #edf0ed;
}

.slot.disabled .slot-state {
  color: #b6c0ba;
}

.legend {
  display: flex;
  gap: 14px;
  margin: 4px 0 2px;
  font-size: 11px;
  color: var(--muted);
}

.legend > span {
  display: inline-flex;
  gap: 5px;
  align-items: center;
}

.lg {
  width: 12px;
  height: 12px;
  border-radius: 4px;
}

.lg.free {
  background: #f7faf8;
  border: 1px solid #dbe4de;
}

.lg.busy {
  background: #eef1ee;
  border: 1px solid #e6eae6;
}

.lg.picked {
  background: var(--primary);
}

.seat-note {
  display: flex;
  gap: 5px;
  align-items: center;
  margin-top: 12px;
  font-size: 10px;
  color: var(--muted);
}

.pdot {
  width: 6px;
  height: 6px;
  background: var(--accent);
  border-radius: 50%;
}

.book-bar {
  position: fixed;
  bottom: calc(66px + env(safe-area-inset-bottom) + var(--dock-reserve, 0px));
  left: 50%;
  z-index: 90;
  display: flex;
  gap: 12px;
  align-items: center;
  width: 100%;
  max-width: 460px;
  padding: 10px 16px;
  background: rgba(255, 255, 255, 0.96);
  border-top: 1px solid var(--line);
  transform: translateX(-50%);
  backdrop-filter: blur(12px);
}

.bar-text {
  flex: 1;
  min-width: 0;
}

.bar-text strong {
  display: block;
  font-size: 13px;
  font-weight: 700;
}

.bar-text small {
  display: block;
  margin-top: 1px;
  font-size: 11px;
  color: var(--muted);
}

.bar-btn {
  flex: none;
  height: 42px;
  padding: 0 26px;
}

.confirm-summary {
  padding: 12px 14px;
  margin-bottom: 14px;
  background: #f6faf8;
  border-radius: 14px;
}

.cs-seat {
  display: flex;
  gap: 8px;
  align-items: center;
  color: var(--primary);
}

.cs-seat b {
  font-size: 20px;
  font-weight: 700;
}

.cs-seat span {
  margin-left: auto;
  font-size: 12px;
  color: var(--muted);
}

.cs-rows {
  display: grid;
  gap: 6px;
  margin-top: 10px;
}

.cs-rows > div {
  display: flex;
  justify-content: space-between;
  font-size: 12px;
}

.cs-rows span {
  color: var(--muted);
}

.cs-rows strong {
  font-weight: 600;
}

.confirm-tip {
  display: flex;
  gap: 5px;
  align-items: center;
  margin: 2px 0 14px;
  font-size: 11px;
  line-height: 1.5;
  color: var(--muted);
}
</style>
