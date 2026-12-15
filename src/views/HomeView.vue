<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import AppIcon from '../components/AppIcon.vue'
import NoticeBar from '../components/NoticeBar.vue'
import { SLOTS } from '../data/library'
import { isSeatTaken, loadAllSeats, loadAnnouncements, loadMeta, loadMine, phaseOf, store } from '../stores/booking'
import { shouldPopup, suppressNotice, suppressedIds } from '../lib/notice'
import { addDays, formatDayCN, minutesOf, todayISO } from '../lib/time'
import { useGlassSceneCard } from '../liquid-glass/adapter/use-glass-scene-card.js'
import { useGlassHeroBackground } from '../liquid-glass/adapter/use-glass-hero-background.js'

const now = ref(Date.now())
const noticeOpen = ref(false)
const popupItems = ref([])
let timer = null

onMounted(() => {
  loadMine()
  timer = setInterval(() => {
    now.value = Date.now()
  }, 30000)
})

onUnmounted(() => {
  if (timer) clearInterval(timer)
})

const nowDate = computed(() => new Date(now.value))

const isOpen = computed(() => {
  const mins = nowDate.value.getHours() * 60 + nowDate.value.getMinutes()
  return mins >= 8 * 60 && mins < 22 * 60
})

const greeting = computed(() => {
  const hour = nowDate.value.getHours()
  if (hour < 6) return '夜深了'
  if (hour < 11) return '早上好'
  if (hour < 14) return '中午好'
  if (hour < 18) return '下午好'
  return '晚上好'
})

/** 首页统计使用当前或下一个时段，闭馆后顺延到明天。 */
const preview = computed(() => {
  const mins = nowDate.value.getHours() * 60 + nowDate.value.getMinutes()
  const slot = SLOTS.find((item) => minutesOf(item.end) > mins)
  if (slot) return { date: todayISO(), slot, label: '今日' }
  return { date: addDays(todayISO(), 1), slot: SLOTS[0], label: '明日' }
})

const areaCards = computed(() =>
  store.areas.map((area) => {
    const seats = area.seats || []
    const free = seats.filter(
      (seat) => !isSeatTaken(area.id, seat.id, preview.value.date, preview.value.slot.id),
    ).length
    return { ...area, free, total: seats.length }
  }),
)

// 区域来自后端，加载完再拉占用
onMounted(async () => {
  await loadMeta()
  loadAllSeats(preview.value.date)

  // 公告：首屏弹窗只弹一次（本次会话），已被"不再弹出"的公告直接过滤
  const list = await loadAnnouncements()
  const suppressed = new Set(suppressedIds())
  popupItems.value = (list || []).filter((item) => !suppressed.has(String(item.id)))
  if (shouldPopup(popupItems.value)) noticeOpen.value = true
})

function dismissNotice() {
  noticeOpen.value = false
}

function dismissNoticeForever() {
  popupItems.value.forEach((item) => suppressNotice(item.id))
  noticeOpen.value = false
}

// 预统计的日期/时段变了就重新拉占用（首屏与跨天都会触发）
watch(
  () => `${preview.value.date}|${preview.value.slot.id}`,
  () => {
    if (store.areas.length) loadAllSeats(preview.value.date)
  },
)

const totalFree = computed(() => areaCards.value.reduce((sum, area) => sum + area.free, 0))

const nextReservation = computed(() => {
  const upcoming = store.reservations
    .filter((item) => phaseOf(item) === 'upcoming')
    .sort((a, b) => `${a.date} ${a.start}`.localeCompare(`${b.date} ${b.start}`))
  return upcoming[0] || null
})

// S2-B: the hero's real CSS gradient background (linear 150deg + radial amber)
// is drawn by the global WebGL scene. DOM keeps all hero text/buttons/CTA and
// the ::after decoration; the CSS gradient is restored when the stage is
// unavailable. Register the hero owner BEFORE the stats card so the Scene
// order is: hero gradient surfaces -> stats card scene surface -> card glass.
const heroRef = ref(null)
useGlassHeroBackground(heroRef, { ownerId: 'home:hero:scene' })

// S2-A: the "今日空闲座位 / 开放区域 / 天可预约" strip is the first real
// business card whose visual surface is drawn by the global WebGL stage
// (ownerId `home:quick-stats:*`). The DOM keeps the numbers/labels; the
// background + shadow are handed over to the renderer while the card is
// registered, and the original CSS card comes back if the stage is unavailable.
const quickStatsRef = ref(null)
useGlassSceneCard(quickStatsRef, {
  sceneOwnerId: 'home:quick-stats:scene',
  glassOwnerId: 'home:quick-stats:glass',
  cornerRadius: 18,
  // --bg of the page shell (#f4f6f3) — the surface the glass refracts.
  backdropColor: [244 / 255, 246 / 255, 243 / 255, 1],
  backdropPadding: 8,
  // The card overlaps the hero by 30px (margin-top: -30px). Above the hero
  // bottom the real background is the hero gradient (already in the Scene);
  // only below it should the flat page-colour backdrop be painted.
  backdropTopBoundary: (viewport) => {
    const hero = heroRef.value
    if (!hero) return null
    const r = hero.getBoundingClientRect()
    return r.bottom + (window.scrollY || 0) - viewport.stageRect.top
  },
})

// S2-C: second real card — the conditional "下一场" reservation card
// (`.next-card.card`). Its visual surface uses the upstream `glass-shape`
// optical pipeline (real refraction / blur / saturation / depth / rim
// highlight) sampling the internal Scene FBO; the DOM keeps all text/tag/
// chevron/click behavior. The flat page background is registered as the
// scene backdrop (upstream glass samples the Scene FBO).
const nextCardRef = ref(null)
useGlassSceneCard(nextCardRef, {
  sceneOwnerId: 'home:next-card:scene',
  glassOwnerId: 'home:next-card:glass',
  cornerRadius: 16,
  backdropColor: [244 / 255, 246 / 255, 243 / 255, 1],
  backdropPadding: 8,
  // High-transparency material inspired by the upstream Dialog card:
  // transparent surface (not opaque white), genuine lens refraction, moderate
  // blur/vibrancy/depth, plain white rim highlight and soft inner/outer shadow.
  // NOTE: the Home page background behind this card is a flat #f4f6f3 surface;
  // keep brightness neutral so contrast/colorControls don't clip the light
  // backdrop to pure white (the glass should stay see-through, not milky).
  surfaceColor: [1, 1, 1, 0.08],
  refractionHeight: 18,
  refractionAmount: -28,
  blurRadius: 8,
  saturation: 1.15,
  brightness: 0,
  contrast: 1,
  depthEffect: true,
  chromaticAberration: true,
  highlight: {
    mode: 2,
    color: [1, 1, 1],
    angle: Math.PI / 4,
    falloff: 1,
    alpha: 0.55,
    widthDp: 0.6,
  },
  outerShadow: {
    radius: 26,
    alpha: 0.12,
    offsetX: 0,
    offsetY: 8,
    color: [20 / 255, 42 / 255, 35 / 255],
  },
  innerShadow: { radius: 10, alpha: 0.08, offsetX: 0, offsetY: 1 },
})
</script>

<template>
  <div class="page home">
    <NoticeBar :items="store.announcements" />

    <section ref="heroRef" class="hero">
      <div class="hero-top">
        <div class="brand">
          <AppIcon name="book" :size="17" />
          <span>图书馆预约</span>
        </div>
        <span class="open-pill" :class="{ closed: !isOpen }">
          <i aria-hidden="true" />
          {{ isOpen ? '开放中' : '已闭馆' }}
        </span>
      </div>

      <p class="hero-greet">{{ greeting }}，{{ store.user ? store.user.name : '同学' }}</p>
      <h1>找个安静的位置<br />开始今天的学习</h1>
      <p class="hero-sub">08:00 — 22:00 · 可预约未来 7 天</p>

      <div class="hero-cta-row">
        <router-link class="btn hero-cta" to="/book">
          立即选座
          <AppIcon name="chevron" :size="16" />
        </router-link>
        <router-link class="btn hero-ghost" to="/mine">我的预约</router-link>
      </div>
    </section>

    <div class="home-body">
      <div ref="quickStatsRef" class="quick-stats card">
        <div>
          <b>{{ totalFree }}</b>
          <span>{{ preview.label }}空闲座位</span>
        </div>
        <i class="divider" aria-hidden="true" />
        <div>
          <b>{{ areaCards.length }}</b>
          <span>开放区域</span>
        </div>
        <i class="divider" aria-hidden="true" />
        <div>
          <b>7</b>
          <span>天可预约</span>
        </div>
      </div>

      <router-link
        v-if="nextReservation"
        ref="nextCardRef"
        class="next-card card"
        :to="{ name: 'detail', params: { id: nextReservation.id } }"
      >
        <span class="next-tag">下一场</span>
        <div class="next-main">
          <strong>{{ nextReservation.seatId }} · {{ nextReservation.areaName }}</strong>
          <p>{{ formatDayCN(nextReservation.date) }} · {{ nextReservation.start }} — {{ nextReservation.end }}</p>
        </div>
        <AppIcon name="chevron" :size="16" />
      </router-link>

      <section>
        <div class="section-head">
          <h2>选择区域</h2>
          <span class="more">{{ preview.label }} {{ preview.slot.start }} 时段</span>
        </div>
        <div class="area-list">
          <router-link
            v-for="area in areaCards"
            :key="area.id"
            class="area-row card"
            :to="{ path: '/book', query: { area: area.id } }"
          >
            <span class="area-ico" :class="area.tone">
              <AppIcon :name="area.icon" :size="20" />
            </span>
            <div class="area-main">
              <strong>{{ area.name }}</strong>
              <small>{{ area.floor }} · {{ area.desc }}</small>
            </div>
            <div class="area-stat">
              <b>{{ area.free }}</b>
              <small>空闲</small>
            </div>
            <AppIcon class="chev" name="chevron" :size="16" />
          </router-link>
        </div>
        <p v-if="!areaCards.length" class="area-empty">
          {{ store.error || '暂无开放区域。请联系管理员在管理系统中添加场所与座位。' }}
        </p>
      </section>

      <section v-if="store.announcements.length">
        <div class="section-head">
          <h2>入馆公告</h2>
        </div>
        <ul class="notice card">
          <li v-for="(item, index) in store.announcements" :key="item.id">
            <span class="notice-no">{{ String(index + 1).padStart(2, '0') }}</span>
            <div>
              <strong>{{ item.title }}</strong>
              <p>{{ item.content }}</p>
            </div>
          </li>
        </ul>
      </section>

      <p class="home-foot">座位预约 · 到馆签到 · 文明使用</p>
    </div>

    <div v-if="noticeOpen" class="notice-mask" role="dialog" aria-modal="true" aria-label="公告">
      <div class="notice-dialog">
        <h3>公告</h3>
        <div class="notice-scroll">
          <article v-for="item in popupItems" :key="item.id">
            <strong>{{ item.title }}</strong>
            <p v-if="item.content">{{ item.content }}</p>
          </article>
        </div>
        <div class="notice-actions">
          <button type="button" class="btn notice-ghost" @click="dismissNoticeForever">
            我知道了，后续不再弹出
          </button>
          <button type="button" class="btn primary" @click="dismissNotice">我知道了</button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.hero {
  position: relative;
  /* S2-B: keep the hero content + ::after ring in a stacking context above
     the global Stage (z-index:1, earlier in DOM), while the CSS gradient
     background is handed over to the WebGL scene when data-glass-scene=on. */
  z-index: 1;
  padding: 22px 20px 56px;
  overflow: hidden;
  color: #f3faf7;
  background:
    radial-gradient(120% 90% at 88% 0%, rgba(226, 163, 60, 0.34), transparent 55%),
    linear-gradient(150deg, #119a8c 0%, #0f766e 46%, #0b5751 100%);
  border-radius: 0 0 30px 30px;
}

.hero[data-glass-scene='on'] {
  background: transparent;
}

.hero::after {
  position: absolute;
  right: -70px;
  bottom: -110px;
  width: 260px;
  height: 260px;
  content: '';
  border: 34px solid rgba(255, 255, 255, 0.07);
  border-radius: 50%;
}

.hero-top {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.brand {
  display: inline-flex;
  gap: 7px;
  align-items: center;
  padding: 6px 12px 6px 9px;
  font-size: 13px;
  font-weight: 600;
  background: rgba(255, 255, 255, 0.14);
  border: 1px solid rgba(255, 255, 255, 0.2);
  border-radius: 999px;
}

.open-pill {
  display: inline-flex;
  gap: 6px;
  align-items: center;
  padding: 4px 10px;
  font-size: 11px;
  color: #eafff8;
  background: rgba(9, 50, 44, 0.35);
  border-radius: 999px;
}

.open-pill i {
  width: 6px;
  height: 6px;
  background: #5eead4;
  border-radius: 50%;
  box-shadow: 0 0 0 3px rgba(94, 234, 212, 0.2);
}

.open-pill.closed i {
  background: #fcd34d;
  box-shadow: 0 0 0 3px rgba(252, 211, 77, 0.18);
}

.hero-greet {
  position: relative;
  z-index: 1;
  margin-top: 26px;
  font-size: 13px;
  opacity: 0.75;
}

.hero h1 {
  position: relative;
  z-index: 1;
  margin-top: 8px;
  font-size: 25px;
  font-weight: 700;
  line-height: 1.38;
  letter-spacing: 0.4px;
}

.hero-sub {
  position: relative;
  z-index: 1;
  margin-top: 10px;
  font-size: 12px;
  opacity: 0.72;
}

.hero-cta-row {
  position: relative;
  z-index: 1;
  display: flex;
  gap: 10px;
  margin-top: 22px;
}

.hero-cta {
  height: 46px;
  padding: 0 22px;
  color: var(--primary-dark);
  background: #fff;
  border-color: transparent;
  box-shadow: 0 10px 24px rgba(4, 45, 38, 0.22);
}

.hero-ghost {
  height: 46px;
  color: #fff;
  background: rgba(255, 255, 255, 0.08);
  border-color: rgba(255, 255, 255, 0.35);
}

.home-body {
  position: relative;
  z-index: 2;
  padding: 0 16px;
  margin-top: -30px;
}

.quick-stats {
  display: flex;
  align-items: center;
  padding: 15px 6px;
  text-align: center;
  border-radius: 18px;
}

/* S2-A: while the card surface is rendered by the global WebGL stage, the DOM
   hands over its background + shadow (the stage draws both). When the stage is
   unavailable the attribute is removed and the original CSS card is restored. */
.quick-stats[data-glass-scene='on'] {
  background: transparent;
  box-shadow: none;
}

.quick-stats > div {
  flex: 1;
}

.quick-stats b {
  display: block;
  font-size: 20px;
  font-weight: 700;
  color: var(--primary);
}

.quick-stats span {
  font-size: 11px;
  color: var(--muted);
}

.divider {
  width: 1px;
  height: 26px;
  background: var(--line);
}

.next-card {
  display: flex;
  gap: 10px;
  align-items: center;
  width: 100%;
  padding: 14px 16px;
  margin-top: 14px;
}

/* S2-C: while the upstream glass-shape surface is rendered by the global
   WebGL stage, the DOM hands over its card background + shadow; removing the
   attribute (stage unavailable / owner released) restores the original CSS
   card. Text, tag, chevron and router-link interaction stay in the DOM. */
.next-card[data-glass-scene='on'] {
  background: transparent;
  box-shadow: none;
}

.next-tag {
  flex: none;
  padding: 3px 8px;
  font-size: 10px;
  color: #8a5a09;
  background: #fdf3dd;
  border-radius: 999px;
}

.next-main {
  flex: 1;
  min-width: 0;
  text-align: left;
}

.next-main strong {
  font-size: 13px;
}

.next-main p {
  margin-top: 2px;
  font-size: 11px;
  color: var(--muted);
}

.area-list {
  display: grid;
  gap: 10px;
}

.area-empty {
  margin: 0;
  padding: 18px 16px;
  font-size: 12.5px;
  line-height: 1.7;
  color: #7b8a83;
  text-align: center;
  background: #f7faf8;
  border: 1px dashed #dbe4de;
  border-radius: 14px;
}

.area-row {
  display: flex;
  gap: 12px;
  align-items: center;
  padding: 13px 14px;
  transition: transform 0.15s ease;
}

.area-row:active {
  transform: scale(0.99);
}

.area-ico {
  display: grid;
  flex: none;
  place-items: center;
  width: 42px;
  height: 42px;
  color: var(--primary);
  background: var(--primary-soft);
  border-radius: 13px;
}

.area-ico.b {
  color: #b07816;
  background: #fdf3e2;
}

.area-ico.c {
  color: #3b64b5;
  background: #ebf0fb;
}

.area-main {
  flex: 1;
  min-width: 0;
}

.area-main strong {
  display: block;
  font-size: 14px;
}

.area-main small {
  display: block;
  margin-top: 2px;
  overflow: hidden;
  font-size: 11px;
  color: var(--muted);
  white-space: nowrap;
  text-overflow: ellipsis;
}

.area-stat {
  text-align: right;
}

.area-stat b {
  display: block;
  font-size: 16px;
  color: var(--primary);
}

.area-stat small {
  font-size: 10px;
  color: var(--muted);
}

.chev {
  color: #c3cdc6;
}

.notice {
  padding: 6px 16px;
}

.notice li {
  display: flex;
  gap: 12px;
  padding: 12px 0;
  border-bottom: 1px solid var(--line);
}

.notice li:last-child {
  border-bottom: 0;
}

.notice-no {
  display: grid;
  flex: none;
  place-items: center;
  min-width: 22px;
  height: 22px;
  margin-top: 1px;
  font-size: 10px;
  font-weight: 700;
  color: var(--primary);
  background: var(--primary-soft);
  border-radius: 7px;
}

.notice strong {
  font-size: 13px;
  font-weight: 600;
}

.notice p {
  margin-top: 2px;
  font-size: 11px;
  line-height: 1.55;
  color: var(--muted);
}

.home-foot {
  margin: 26px 0 4px;
  font-size: 11px;
  color: #a9b3ad;
  text-align: center;
}

/* ---------- 公告弹窗 ---------- */
.notice-mask {
  position: fixed;
  inset: 0;
  z-index: 60;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: rgba(12, 28, 24, 0.45);
  backdrop-filter: blur(2px);
}

.notice-dialog {
  width: 100%;
  max-width: 420px;
  max-height: 76vh;
  padding: 20px 18px 14px;
  display: flex;
  flex-direction: column;
  background: var(--surface);
  border-radius: var(--radius);
  box-shadow: var(--shadow);
}

.notice-dialog h3 {
  margin-bottom: 10px;
  font-size: 16px;
  color: var(--ink);
}

.notice-scroll {
  overflow-y: auto;
  margin-bottom: 14px;
}

.notice-scroll article + article {
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px dashed var(--line);
}

.notice-scroll strong {
  font-size: 14px;
  color: var(--ink);
}

.notice-scroll p {
  margin-top: 5px;
  font-size: 13px;
  line-height: 1.6;
  color: var(--ink-2);
  white-space: pre-wrap;
}

.notice-actions {
  display: flex;
  gap: 8px;
}

.notice-actions .btn {
  flex: 1;
  font-size: 13px;
}

.notice-ghost {
  color: var(--muted);
  background: var(--bg);
  border: 1px solid var(--line);
}
</style>
