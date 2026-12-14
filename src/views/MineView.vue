<script setup>
import { computed, onMounted, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import TopBar from '../components/TopBar.vue'
import AppIcon from '../components/AppIcon.vue'
import EmptyState from '../components/EmptyState.vue'
import BottomSheet from '../components/BottomSheet.vue'
import ConfirmDialog from '../components/ConfirmDialog.vue'
import {
  cancelReservation,
  changePassword,
  clearReservations,
  isLoggedIn,
  isOngoing,
  loadMine,
  logout as logoutReader,
  phaseOf,
  store,
  updateProfile,
  userStats,
} from '../stores/booking'
import { dayOf, formatDayCN, monthOf } from '../lib/time'
import { showToast } from '../lib/toast'

const router = useRouter()

onMounted(() => {
  loadMine()
})

const tabs = [
  { key: 'upcoming', label: '待使用' },
  { key: 'done', label: '已完成' },
  { key: 'cancelled', label: '已取消' },
]
const activeTab = ref('upcoming')

const EMPTY = {
  upcoming: { title: '还没有待使用的预约', sub: '挑一个安静的座位，开始今天的学习吧' },
  done: { title: '暂无已完成的预约', sub: '完成签到并使用后，记录会出现在这里' },
  cancelled: { title: '暂无已取消的预约', sub: '取消的预约会保留在这里' },
}

const groups = computed(() => {
  const map = { upcoming: [], done: [], cancelled: [] }
  const sorted = [...store.reservations].sort((a, b) =>
    `${b.date} ${b.start}`.localeCompare(`${a.date} ${a.start}`),
  )
  sorted.forEach((item) => {
    map[phaseOf(item)].push(item)
  })
  map.upcoming.sort((a, b) => `${a.date} ${a.start}`.localeCompare(`${b.date} ${b.start}`))
  return map
})

const stats = computed(() => userStats())
const initial = computed(() => (store.user?.name ? store.user.name.slice(0, 1) : '未'))

function stateText(item) {
  if (item.status === 'cancelled') return '已取消'
  if (phaseOf(item) === 'done') return '已完成'
  if (isOngoing(item)) return item.checkedIn ? '已签到' : '使用中'
  return item.checkedIn ? '已签到' : '待使用'
}

function stateClass(item) {
  if (item.status === 'cancelled') return 'cancelled'
  if (phaseOf(item) === 'done') return 'done'
  return item.checkedIn ? 'done' : 'upcoming'
}

function openDetail(item) {
  router.push({ name: 'detail', params: { id: item.id } })
}

const confirmState = reactive({
  open: false,
  kind: '',
  id: '',
  title: '',
  message: '',
  confirmText: '确定',
})

function askCancel(item) {
  Object.assign(confirmState, {
    open: true,
    kind: 'cancel',
    id: item.id,
    title: '取消预约',
    message: `确定取消 ${formatDayCN(item.date)} ${item.start} — ${item.end} 的预约吗？座位会释放给其他读者。`,
    confirmText: '取消预约',
  })
}

function askClear() {
  if (!store.reservations.length) {
    showToast('暂无预约记录')
    return
  }
  Object.assign(confirmState, {
    open: true,
    kind: 'clear',
    id: '',
    title: '清除预约记录',
    message: '确定清除全部预约记录吗？该操作不可恢复。',
    confirmText: '清除',
  })
}

async function handleConfirm() {
  if (confirmState.kind === 'cancel') {
    try {
      await cancelReservation(confirmState.id)
      showToast('预约已取消')
    } catch (error) {
      showToast(error.message || '取消失败')
    }
  } else if (confirmState.kind === 'clear') {
    clearReservations()
    showToast('本地记录已清理')
  }
}

async function logout() {
  await logoutReader()
  showToast('已退出登录')
  // 「我的」是登录后页面，退出后直接回登录页
  router.replace({ name: 'login', query: { redirect: '/mine' } })
}

// ---------- 个人信息 ----------
const loginOpen = ref(false)
const loginForm = reactive({ name: '', phone: '' })
const saving = ref(false)

function openLogin() {
  if (!isLoggedIn()) {
    router.push({ name: 'login', query: { redirect: '/mine' } })
    return
  }
  loginForm.name = store.user?.name || ''
  loginForm.phone = store.user?.phone || ''
  loginOpen.value = true
}

async function submitLogin() {
  const name = loginForm.name.trim()
  const phone = loginForm.phone.trim()
  if (!name) {
    showToast('请填写姓名')
    return
  }
  if (phone && !/^1\d{10}$/.test(phone)) {
    showToast('手机号格式不正确')
    return
  }
  saving.value = true
  try {
    await updateProfile({ name, phone })
    loginOpen.value = false
    showToast('个人信息已保存')
  } catch (error) {
    showToast(error.message || '保存失败')
  } finally {
    saving.value = false
  }
}

// ---------- 修改密码 ----------
const pwdOpen = ref(false)
const pwdForm = reactive({ old: '', next: '', confirm: '' })

async function submitPassword() {
  if (!pwdForm.next) {
    showToast('请输入新密码')
    return
  }
  if (pwdForm.next.length < 6) {
    showToast('新密码至少 6 位')
    return
  }
  if (pwdForm.next !== pwdForm.confirm) {
    showToast('两次输入的新密码不一致')
    return
  }
  saving.value = true
  try {
    await changePassword({ old: pwdForm.old, next: pwdForm.next })
    pwdOpen.value = false
    pwdForm.old = ''
    pwdForm.next = ''
    pwdForm.confirm = ''
    showToast('密码已修改')
  } catch (error) {
    showToast(error.message || '修改失败')
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <div class="page mine">
    <TopBar title="我的" sub="预约记录与个人信息" />

    <div class="mine-body">
      <section class="user-card card">
        <div class="avatar" :class="{ guest: !store.user }">
          {{ store.user ? initial : '未' }}
        </div>
        <div class="user-info">
          <strong>{{ store.user ? store.user.name : '还未填写个人信息' }}</strong>
          <span>{{ store.user ? `学号 ${store.user.studentId}` : '填写后预约可自动带入信息' }}</span>
        </div>
        <button v-if="!store.user" class="btn btn-primary btn-sm" type="button" @click="openLogin">
          去填写
        </button>
        <button v-else class="text-btn" type="button" @click="openLogin">编辑</button>
      </section>

      <section class="stats">
        <div class="stat card">
          <b>{{ stats.upcoming }}</b>
          <span>待使用</span>
        </div>
        <div class="stat card">
          <b>{{ stats.total }}</b>
          <span>累计预约</span>
        </div>
        <div class="stat card">
          <b>{{ stats.checkedIn }}</b>
          <span>已签到</span>
        </div>
      </section>

      <div class="seg">
        <button
          v-for="tab in tabs"
          :key="tab.key"
          type="button"
          :class="{ active: activeTab === tab.key }"
          @click="activeTab = tab.key"
        >
          {{ tab.label }}
          <i v-if="groups[tab.key].length">{{ groups[tab.key].length }}</i>
        </button>
      </div>

      <div v-if="groups[activeTab].length" class="res-list">
        <article
          v-for="item in groups[activeTab]"
          :key="item.id"
          class="res-card card"
          @click="openDetail(item)"
        >
          <div class="res-date">
            <b>{{ dayOf(item.date) }}</b>
            <span>{{ monthOf(item.date) }} 月</span>
          </div>
          <div class="res-main">
            <div class="res-top">
              <strong>{{ item.seatId }} · {{ item.areaName }}</strong>
              <span class="state" :class="stateClass(item)">{{ stateText(item) }}</span>
            </div>
            <p class="res-time">{{ formatDayCN(item.date) }} · {{ item.start }} — {{ item.end }}</p>
          </div>
          <div class="res-actions" @click.stop>
            <button
              v-if="phaseOf(item) === 'upcoming'"
              class="mini-btn danger"
              type="button"
              @click="askCancel(item)"
            >
              取消
            </button>
            <button class="mini-btn" type="button" @click="openDetail(item)">详情</button>
          </div>
        </article>
      </div>

      <EmptyState v-else :title="EMPTY[activeTab].title" :sub="EMPTY[activeTab].sub">
        <router-link
          v-if="activeTab === 'upcoming'"
          class="btn btn-primary btn-sm empty-cta"
          to="/book"
        >
          去选座
        </router-link>
      </EmptyState>

      <section class="menu card">
        <button
          class="menu-row"
          type="button"
          @click="showToast('开放时间 08:00 — 22:00，请保持安静、勿占座。', 2600)"
        >
          入馆须知
          <AppIcon name="chevron" :size="16" />
        </button>
        <button class="menu-row" type="button" @click="askClear">
          清除预约记录
          <AppIcon name="chevron" :size="16" />
        </button>
        <button v-if="store.user" class="menu-row danger" type="button" @click="logout">
          退出登录
          <AppIcon name="chevron" :size="16" />
        </button>
      </section>

      <p class="mine-foot">图书馆座位预约 · 数据已同步</p>
    </div>

    <BottomSheet v-model="loginOpen" title="个人信息">
      <label class="field">
        <span>学号（登录用，不可改）</span>
        <input :value="store.user?.studentId || ''" disabled />
      </label>
      <label class="field">
        <span>姓名</span>
        <input v-model="loginForm.name" maxlength="20" placeholder="请输入真实姓名" />
      </label>
      <label class="field">
        <span>手机号（选填）</span>
        <input
          v-model="loginForm.phone"
          inputmode="tel"
          maxlength="11"
          placeholder="用于接收预约提醒"
        />
      </label>
      <button class="btn btn-primary btn-block sheet-submit" type="button" :disabled="saving" @click="submitLogin">
        保存
      </button>
      <button class="btn btn-block sheet-submit" type="button" @click="pwdOpen = true">
        修改密码
      </button>
    </BottomSheet>

    <BottomSheet v-model="pwdOpen" title="修改密码">
      <label class="field">
        <span>当前密码</span>
        <input v-model="pwdForm.old" type="password" maxlength="32" placeholder="首次设置密码可留空" />
      </label>
      <label class="field">
        <span>新密码</span>
        <input v-model="pwdForm.next" type="password" maxlength="32" placeholder="至少 6 位" />
      </label>
      <label class="field">
        <span>确认新密码</span>
        <input v-model="pwdForm.confirm" type="password" maxlength="32" placeholder="再输一次" />
      </label>
      <button class="btn btn-primary btn-block sheet-submit" type="button" :disabled="saving" @click="submitPassword">
        确认修改
      </button>
    </BottomSheet>

    <ConfirmDialog
      v-model="confirmState.open"
      :title="confirmState.title"
      :message="confirmState.message"
      :confirm-text="confirmState.confirmText"
      danger
      @confirm="handleConfirm"
    />
  </div>
</template>

<style scoped>
.mine-body {
  padding: 14px 16px 0;
}

.user-card {
  display: flex;
  gap: 12px;
  align-items: center;
  padding: 16px;
}

.avatar {
  display: grid;
  flex: none;
  place-items: center;
  width: 50px;
  height: 50px;
  font-size: 20px;
  font-weight: 700;
  color: #fff;
  background: linear-gradient(145deg, #16a394, #0b5e57);
  border-radius: 16px;
}

.avatar.guest {
  color: var(--muted);
  background: #edf1ee;
}

.user-info {
  flex: 1;
  min-width: 0;
}

.user-info strong {
  display: block;
  font-size: 16px;
}

.user-info span {
  display: block;
  margin-top: 3px;
  overflow: hidden;
  font-size: 11px;
  color: var(--muted);
  white-space: nowrap;
  text-overflow: ellipsis;
}

.stats {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 10px;
  margin-top: 12px;
}

.stat {
  padding: 12px 4px;
  text-align: center;
}

.stat b {
  display: block;
  font-size: 20px;
  color: var(--primary);
}

.stat span {
  font-size: 10px;
  color: var(--muted);
}

.seg {
  display: flex;
  gap: 2px;
  padding: 3px;
  margin: 18px 0 12px;
  background: #e8ede9;
  border-radius: 12px;
}

.seg button {
  flex: 1;
  height: 34px;
  font-size: 12px;
  color: var(--muted);
  border-radius: 10px;
  transition: 0.16s ease;
}

.seg button.active {
  font-weight: 600;
  color: var(--primary-dark);
  background: #fff;
  box-shadow: 0 2px 8px rgba(20, 42, 35, 0.08);
}

.seg i {
  display: inline-block;
  padding: 1px 5px;
  margin-left: 3px;
  font-size: 10px;
  font-style: normal;
  color: var(--primary);
  background: var(--primary-soft);
  border-radius: 999px;
}

.res-card {
  display: flex;
  gap: 12px;
  align-items: center;
  padding: 14px;
  margin-bottom: 10px;
}

.res-date {
  flex: none;
  width: 44px;
  padding: 6px 0;
  text-align: center;
  background: #f5faf8;
  border-radius: 10px;
}

.res-date b {
  display: block;
  font-size: 18px;
  color: var(--primary);
}

.res-date span {
  font-size: 9px;
  color: var(--muted);
}

.res-main {
  flex: 1;
  min-width: 0;
}

.res-top {
  display: flex;
  gap: 6px;
  align-items: center;
}

.res-top strong {
  overflow: hidden;
  font-size: 13px;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.state {
  flex: none;
  padding: 2px 7px;
  font-size: 10px;
  color: var(--primary-dark);
  background: var(--primary-soft);
  border-radius: 999px;
}

.state.done {
  color: #6d7b74;
  background: #eff2f0;
}

.state.cancelled {
  color: #a06a66;
  background: #f8efee;
}

.res-time {
  margin-top: 4px;
  font-size: 11px;
  color: var(--muted);
}

.res-actions {
  display: flex;
  flex: none;
  flex-direction: column;
  gap: 6px;
}

.mini-btn {
  padding: 5px 10px;
  font-size: 11px;
  color: var(--ink-2);
  background: #fbfcfb;
  border: 1px solid var(--line);
  border-radius: 8px;
}

.mini-btn.danger {
  color: var(--danger);
  background: #fdf5f4;
  border-color: #f0dcd9;
}

.empty-cta {
  margin-top: 14px;
}

.menu {
  padding: 0 16px;
  margin-top: 18px;
}

.menu-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  height: 50px;
  font-size: 13px;
  color: var(--ink-2);
  border-bottom: 1px solid var(--line);
}

.menu-row:last-child {
  border-bottom: 0;
}

.menu-row :deep(.app-icon) {
  color: #c3cdc6;
}

.menu-row.danger {
  color: var(--danger);
}

.mine-foot {
  margin: 24px 0 4px;
  font-size: 11px;
  color: #a9b3ad;
  text-align: center;
}

.sheet-submit {
  margin-top: 6px;
}
</style>
