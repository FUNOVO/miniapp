import { createRouter, createWebHashHistory } from 'vue-router'
import HomeView from '../views/HomeView.vue'
import BookView from '../views/BookView.vue'
import MineView from '../views/MineView.vue'
import DetailView from '../views/DetailView.vue'
import LoginView from '../views/LoginView.vue'
import CheckInView from '../views/CheckInView.vue'
import GlassLabView from '../views/GlassLabView.vue'
import { ensureSessionRestored, isLoggedIn } from '../stores/booking'

const routes = [
  {
    path: '/login',
    name: 'login',
    component: LoginView,
    meta: { title: '登录', public: true, hideTab: true },
  },
  { path: '/', name: 'home', component: HomeView, meta: { title: '图书馆预约' } },
  { path: '/book', name: 'book', component: BookView, meta: { title: '预约座位' } },
  { path: '/mine', name: 'mine', component: MineView, meta: { title: '我的预约' } },
  {
    path: '/checkin',
    name: 'checkin',
    component: CheckInView,
    meta: { title: '扫码签到', hideTab: true },
  },
  {
    path: '/reservation/:id',
    name: 'detail',
    component: DetailView,
    meta: { title: '预约详情', hideTab: true },
  },
  {
    // P0 独立实验页：不属于业务路由，hideTab 复用现有机制，不进 TabBar
    path: '/liquid-glass-lab',
    name: 'glass-lab',
    component: GlassLabView,
    meta: { title: 'Liquid Glass Lab', hideTab: true },
  },
  { path: '/:pathMatch(.*)*', redirect: '/' },
]

const router = createRouter({
  history: createWebHashHistory(),
  routes,
  scrollBehavior: () => ({ top: 0 }),
})

// 这些页面必须登录：没登录先去登录页，登录完再回原地
const NEED_LOGIN = ['mine', 'detail', 'checkin']

// 扫码地址可能把座位号放在 # 前面（/miniapp/?seat=A01），hash 路由读不到，
// 这里从 location.search 兜底取一次。
function searchParam(name) {
  if (typeof window === 'undefined') return ''
  return new URLSearchParams(window.location.search).get(name) || ''
}

router.beforeEach(async (to) => {
  // 扫桌位二维码进来（带 seat / table 参数）：直接进选座页并自动选中该桌位
  if (to.name === 'home') {
    const seat = String(to.query.seat || to.query.table || searchParam('seat') || searchParam('table') || '')
    if (seat) {
      if (window.location.search) {
        window.history.replaceState(
          null,
          '',
          window.location.pathname + window.location.hash,
        )
      }
      return { name: 'book', query: { seat } }
    }
  }

  // 先等"用本地令牌校验身份"跑完，再决定能不能进受保护页面。
  // 不等的话，旧令牌还没被判定失效，守卫就放行了，进去拉数据必然 401。
  await ensureSessionRestored()

  // 已登录还去登录页：直接进首页/原目标，避免"登录了却停在登录页"
  if (to.name === 'login' && isLoggedIn()) {
    const back = String(to.query.redirect || '')
    return back && back !== '/' && !back.startsWith('/login') ? back : '/'
  }
  if (to.meta.public) return true
  if (!NEED_LOGIN.includes(to.name)) return true
  if (isLoggedIn()) return true
  return { name: 'login', query: { redirect: to.fullPath } }
})

router.afterEach((to) => {
  document.title = to.name === 'home' ? '图书馆预约' : `${to.meta.title} · 图书馆预约`
})

// 任何请求遇到 401（令牌失效）都会发这个事件，统一跳登录页
if (typeof window !== 'undefined') {
  window.addEventListener('reader-expired', () => {
    const current = router.currentRoute.value
    if (current.name === 'login') return
    router.replace({ name: 'login', query: { redirect: current.fullPath } })
  })
}

export default router
