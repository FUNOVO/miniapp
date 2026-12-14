<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import AppIcon from './AppIcon.vue'
import GlassTabBarCanvas from '../liquid-glass/components/GlassTabBarCanvas.vue'

const route = useRoute()

const tabs = [
  { name: 'home', to: '/', label: '首页', icon: 'home' },
  { name: 'book', to: '/book', label: '选座', icon: 'seat' },
  { name: 'mine', to: '/mine', label: '我的', icon: 'user' },
]

// Route name → tab index. This is the ONLY thing TabBar computes for glass
// sync; it never touches the renderer (see migration-docs/09 §9.1).
const TAB_INDEX = { home: 0, book: 1, mine: 2 }
const selectedIndex = computed(() => TAB_INDEX[route.name] ?? 0)

// P1-1 rollback switch: set to false to restore the original CSS tab bar
// (no glass canvas, original padding/background/backdrop-filter).
const glassEnabled = ref(true)

const navEl = ref(null)
const tabEls = ref([])
const layout = ref(null)

let ro = null

function setTabRef(el, index) {
  // <router-link> template refs are component instances; use their root <a>.
  const node = el && (el.$el || el)
  if (node && typeof node.getBoundingClientRect === 'function') tabEls.value[index] = node
}

function onGlassError(payload) {
  // Renderer init/texture/element/context failure: permanently fall back to
  // the original DOM tab bar for this mount (canvas is removed by v-if).
  if (!glassEnabled.value) return
  glassEnabled.value = false
  console.error('[glass-tabbar] disabled after renderer error:', payload)
}

function measure() {
  const nav = navEl.value
  if (!nav) return
  const bar = nav.getBoundingClientRect()
  if (!(bar.width > 0) || !(bar.height > 0)) return
  const measuredTabs = tabEls.value
    .filter((el) => el && el.isConnected)
    .map((el) => {
      const r = el.getBoundingClientRect()
      return { left: r.left, top: r.top, width: r.width, height: r.height }
    })
  layout.value = {
    bar: { left: bar.left, top: bar.top, width: bar.width, height: bar.height },
    tabs: measuredTabs,
  }
  if (import.meta.env.DEV) {
    console.log('[glass-tabbar] measured', {
      bar: layout.value.bar,
      tabs: measuredTabs,
    })
  }
}

onMounted(() => {
  measure()
  ro = new ResizeObserver(measure)
  if (navEl.value) ro.observe(navEl.value)
  tabEls.value.forEach((el) => el && ro.observe(el))
  window.addEventListener('resize', measure)
})

onBeforeUnmount(() => {
  if (ro) {
    ro.disconnect()
    ro = null
  }
  window.removeEventListener('resize', measure)
})
</script>

<template>
  <Teleport to="body">
    <GlassTabBarCanvas
      v-if="glassEnabled && layout"
      :layout="layout"
      :selected-index="selectedIndex"
      @error="onGlassError"
    />
  </Teleport>

  <nav ref="navEl" class="tabbar" :class="{ 'tabbar--glass': glassEnabled }">
    <router-link
      v-for="(tab, index) in tabs"
      :key="tab.name"
      :ref="(el) => setTabRef(el, index)"
      :to="tab.to"
      class="tab"
      :class="{ active: route.name === tab.name }"
    >
      <AppIcon :name="tab.icon" :size="22" />
      <span>{{ tab.label }}</span>
    </router-link>
  </nav>
</template>

<style scoped>
.tabbar {
  position: fixed;
  bottom: 0;
  left: 50%;
  z-index: 100;
  display: flex;
  width: 100%;
  max-width: 460px;
  padding: 6px 10px calc(6px + env(safe-area-inset-bottom));
  background: rgba(255, 255, 255, 0.95);
  border-top: 1px solid var(--line);
  transform: translateX(-50%);
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
}

/* P1-1 glass mode: DOM keeps icons/labels/clicks; background is transparent so
   the canvas under it shows through. Horizontal padding 40px == glassX (36 +
   GLASS_PAD 4) so measured tab rects align with the glass content area.
   Remove this class (glassEnabled=false) to roll back completely. */
.tabbar--glass {
  padding-left: 40px;
  padding-right: 40px;
  background: transparent;
  border-top-color: transparent;
  backdrop-filter: none;
  -webkit-backdrop-filter: none;
}

.tab {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  padding: 7px 0 5px;
  font-size: 11px;
  color: var(--muted);
  border-radius: 12px;
  transition: color 0.16s ease;
}

.tab.active {
  font-weight: 600;
  color: var(--primary);
}
</style>
