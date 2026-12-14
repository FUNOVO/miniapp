<script setup>
import { onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import TopBar from '../components/TopBar.vue'
import AppIcon from '../components/AppIcon.vue'
import { checkInReservation } from '../stores/booking'
import { formatDayCN } from '../lib/time'

const route = useRoute()

// loading（正在签到）/ success / error
const state = ref('loading')
const message = ref('')
const seat = ref('')
const reservation = ref(null)
// 快速切换桌号时，只认最后一次请求的结果
let seq = 0

async function run(value) {
  const current = ++seq
  const key = String(value || '').trim()
  seat.value = key
  reservation.value = null
  if (!key) {
    state.value = 'error'
    message.value = '缺少桌位信息，请重新扫描屏幕上的二维码'
    return
  }
  state.value = 'loading'
  message.value = ''
  try {
    const result = await checkInReservation(key)
    if (current !== seq) return
    reservation.value = result
    state.value = 'success'
  } catch (error) {
    if (current !== seq) return
    state.value = 'error'
    message.value = error.message || '签到失败，请稍后再试'
  }
}

onMounted(() => run(route.query.seat || route.query.table))

// 同一页面里换成另一个桌位的二维码（组件不会重建）时，重新签到
watch(
  () => route.query.seat || route.query.table || '',
  (value) => {
    const raw = Array.isArray(value) ? value[0] : value
    if (String(raw || '').trim() !== seat.value) run(raw)
  },
)
</script>

<template>
  <div class="page checkin">
    <TopBar
      back
      title="扫码签到"
      :sub="state === 'loading' ? '正在校验预约' : state === 'success' ? '已记录到馆时间' : '签到未完成'"
    />

    <section class="card result">
      <template v-if="state === 'loading'">
        <div class="mark"><AppIcon name="clock" :size="34" /></div>
        <h2>正在签到…</h2>
        <p class="sub">正在核对 {{ seat || '桌位' }} 的预约</p>
      </template>

      <template v-else-if="state === 'success'">
        <div class="mark ok"><AppIcon name="check" :size="36" /></div>
        <h2>签到成功</h2>
        <p class="seat">{{ reservation.seatId }} 号座 · {{ reservation.areaName }}</p>
        <p class="sub">
          {{ formatDayCN(reservation.date) }} · {{ reservation.start }} — {{ reservation.end }}
        </p>
        <div class="actions">
          <router-link
            class="btn btn-primary btn-block"
            :to="`/reservation/${reservation.id}`"
          >
            查看预约详情
          </router-link>
          <router-link class="btn btn-block" to="/">回首页</router-link>
        </div>
      </template>

      <template v-else>
        <div class="mark warn"><AppIcon name="info" :size="34" /></div>
        <h2>无法签到</h2>
        <p class="sub">{{ message }}</p>
        <div class="actions">
          <router-link
            class="btn btn-primary btn-block"
            :to="seat ? `/book?seat=${encodeURIComponent(seat)}` : '/book'"
          >
            去选座
          </router-link>
          <router-link class="btn btn-block" to="/mine">我的预约</router-link>
        </div>
      </template>
    </section>
  </div>
</template>

<style scoped>
.checkin {
  padding-bottom: 32px;
}

.result {
  margin: 18px 16px 12px;
  padding: 34px 22px 26px;
  text-align: center;
}

.mark {
  display: grid;
  place-items: center;
  width: 64px;
  height: 64px;
  margin: 0 auto 16px;
  color: var(--brand);
  background: #e9f5f1;
  border-radius: 50%;
}

.mark.ok {
  color: #0f8a63;
  background: #e4f5ed;
}

.mark.warn {
  color: #b9761f;
  background: #fdf2e2;
}

h2 {
  font-size: 19px;
  font-weight: 700;
}

.seat {
  margin-top: 10px;
  font-size: 15px;
  font-weight: 600;
}

.sub {
  margin-top: 8px;
  font-size: 12px;
  line-height: 1.7;
  color: var(--muted);
}

.actions {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-top: 24px;
}
</style>
