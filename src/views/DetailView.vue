<script setup>
import { computed, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import TopBar from '../components/TopBar.vue'
import AppIcon from '../components/AppIcon.vue'
import EmptyState from '../components/EmptyState.vue'
import ConfirmDialog from '../components/ConfirmDialog.vue'
import {
  cancelReservation,
  checkInReservation,
  getReservation,
  isOngoing,
  loadMine,
  phaseOf,
  store,
} from '../stores/booking'
import { formatDayCN } from '../lib/time'
import { showToast } from '../lib/toast'

const route = useRoute()

// 直接刷新详情页时内存里没有数据，先从后端拉一次
onMounted(async () => {
  if (!getReservation(String(route.params.id))) {
    await loadMine()
  }
})

const reservation = computed(() =>
  getReservation(String(route.params.id)) ||
  store.reservations.find((item) => String(item.id) === String(route.params.id)) ||
  null,
)
const phase = computed(() => (reservation.value ? phaseOf(reservation.value) : 'done'))

const statusText = computed(() => {
  const item = reservation.value
  if (!item) return ''
  if (item.status === 'cancelled') return '已取消'
  if (phase.value === 'done') return '已完成'
  if (isOngoing(item)) return item.checkedIn ? '已签到' : '使用中'
  return item.checkedIn ? '已签到' : '待使用'
})

const canCancel = computed(() => phase.value === 'upcoming')
const confirmOpen = ref(false)
const checkInBusy = ref(false)

async function checkIn() {
  const item = reservation.value
  if (!item || checkInBusy.value) return
  checkInBusy.value = true
  try {
    await checkInReservation(item.seatId)
    showToast('签到成功，祝学习愉快')
  } catch (error) {
    showToast(error.message || '签到失败')
  } finally {
    checkInBusy.value = false
  }
}

function cancel() {
  confirmOpen.value = true
}

async function doCancel() {
  try {
    await cancelReservation(reservation.value.id)
    showToast('预约已取消')
  } catch (error) {
    showToast(error.message || '取消失败')
  }
}
</script>

<template>
  <div class="page detail">
    <TopBar back title="预约详情" sub="到馆请按时签到" />

    <template v-if="reservation">
      <section class="ticket card">
        <div class="ticket-main">
          <div class="ticket-top">
            <span class="ticket-kicker">入馆凭证 · E-TICKET</span>
            <span class="ticket-state">{{ statusText }}</span>
          </div>

          <div class="ticket-seat">
            <b>{{ reservation.seatId }}</b>
            <div>
              <strong>{{ reservation.areaName }}</strong>
              <span>{{ reservation.floor }} · 座位号</span>
            </div>
          </div>

          <div class="ticket-time">
            <div>
              <span>日期</span>
              <strong>{{ formatDayCN(reservation.date) }}</strong>
            </div>
            <div>
              <span>时段</span>
              <strong>{{ reservation.start }} — {{ reservation.end }}</strong>
            </div>
          </div>
        </div>
      </section>

      <section class="info card">
        <div class="info-row">
          <span>预约人</span>
          <strong>{{ reservation.userName }}</strong>
        </div>
        <div class="info-row">
          <span>学号</span>
          <strong>{{ reservation.studentId }}</strong>
        </div>
        <div class="info-row">
          <span>联系电话</span>
          <strong>{{ reservation.phone || '未填写' }}</strong>
        </div>
        <div class="info-row">
          <span>签到状态</span>
          <strong :class="{ signed: reservation.checkedIn }">
            {{ reservation.checkedIn ? '已签到' : '未签到' }}
          </strong>
        </div>
      </section>

      <div v-if="canCancel" class="actions">
        <button
          v-if="!reservation.checkedIn"
          class="btn btn-primary btn-block"
          type="button"
          :disabled="checkInBusy"
          @click="checkIn"
        >
          <AppIcon name="check" :size="18" />
          {{ checkInBusy ? '签到中…' : '到馆签到' }}
        </button>
        <button class="btn btn-danger btn-block" type="button" @click="cancel">
          取消预约
        </button>
      </div>
      <p v-else class="action-hint">
        {{ phase === 'cancelled' ? '该预约已取消，座位已释放。' : '预约已完成。' }}
      </p>

      <section class="rules card">
        <h2>入馆须知</h2>
        <ul>
          <li>请在开始前 30 分钟内到馆扫码签到，长时间未到馆座位可能被释放。</li>
          <li>离开超过 30 分钟视为放弃座位，工作人员可安排他人使用。</li>
          <li>请保持安静，爱护公共设施，离馆时带走个人物品。</li>
        </ul>
      </section>

      <ConfirmDialog
        v-model="confirmOpen"
        title="取消预约"
        :message="`确定取消 ${formatDayCN(reservation.date)} ${reservation.start} — ${reservation.end} 的预约吗？座位会释放给其他读者。`"
        confirm-text="取消预约"
        danger
        @confirm="doCancel"
      />
    </template>

    <EmptyState
      v-else
      icon="seat"
      title="预约不存在或已被删除"
      sub="可能已清除本地记录，重新预约一个座位吧"
    >
      <router-link class="btn btn-primary btn-sm empty-cta" to="/book">去选座</router-link>
    </EmptyState>
  </div>
</template>

<style scoped>
.detail {
  padding-bottom: 32px;
}

.ticket {
  position: relative;
  margin: 14px 16px 12px;
}

.ticket-main {
  position: relative;
  padding: 20px 18px 18px;
  overflow: hidden;
  color: #f2faf7;
  background:
    radial-gradient(100% 80% at 100% 0%, rgba(226, 163, 60, 0.35), transparent 60%),
    linear-gradient(150deg, #119a8c, #0f766e 55%, #0b5751);
  border-radius: 16px;
}

.ticket-main::after {
  position: absolute;
  top: -60px;
  right: -50px;
  width: 170px;
  height: 170px;
  content: '';
  border: 26px solid rgba(255, 255, 255, 0.07);
  border-radius: 50%;
}

.ticket-top {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.ticket-kicker {
  font-size: 10px;
  letter-spacing: 1.6px;
  opacity: 0.72;
}

.ticket-state {
  padding: 3px 10px;
  font-size: 10px;
  background: rgba(255, 255, 255, 0.18);
  border-radius: 999px;
}

.ticket-seat {
  position: relative;
  z-index: 1;
  display: flex;
  gap: 14px;
  align-items: center;
  margin-top: 20px;
}

.ticket-seat b {
  font-size: 40px;
  font-weight: 700;
  line-height: 1;
  letter-spacing: 1px;
}

.ticket-seat strong {
  display: block;
  font-size: 13px;
  font-weight: 600;
}

.ticket-seat span {
  display: block;
  margin-top: 3px;
  font-size: 10px;
  opacity: 0.7;
}

.ticket-time {
  position: relative;
  z-index: 1;
  display: flex;
  gap: 28px;
  margin-top: 20px;
}

.ticket-time span {
  display: block;
  margin-bottom: 2px;
  font-size: 10px;
  opacity: 0.62;
}

.ticket-time strong {
  font-size: 12px;
  font-weight: 600;
}

.info {
  padding: 4px 16px;
  margin: 0 16px 12px;
}

.info-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 0;
  font-size: 12px;
  border-bottom: 1px solid var(--line);
}

.info-row:last-child {
  border-bottom: 0;
}

.info-row span {
  color: var(--muted);
}

.info-row strong {
  font-weight: 600;
}

.info-row strong.signed {
  color: var(--primary);
}

.actions {
  display: grid;
  gap: 10px;
  margin: 0 16px 14px;
}

.action-hint {
  margin: 2px 16px 14px;
  font-size: 11px;
  color: var(--muted);
  text-align: center;
}

.rules {
  padding: 16px;
  margin: 0 16px;
}

.rules h2 {
  margin-bottom: 8px;
  font-size: 13px;
  font-weight: 700;
}

.rules li {
  position: relative;
  padding-left: 12px;
  margin-top: 6px;
  font-size: 11px;
  line-height: 1.65;
  color: var(--muted);
}

.rules li::before {
  position: absolute;
  top: 8px;
  left: 2px;
  width: 4px;
  height: 4px;
  content: '';
  background: #c8d3cc;
  border-radius: 50%;
}

.empty-cta {
  margin-top: 14px;
}
</style>
