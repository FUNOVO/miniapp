<script setup>
import { computed, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AppIcon from './AppIcon.vue'
import { useGlassStageTabBar } from '../liquid-glass/adapter/use-glass-tabbar.js'

const route = useRoute()
const router = useRouter()

const tabs = [
  { name: 'home', to: '/', label: '首页', icon: 'home' },
  { name: 'book', to: '/book', label: '选座', icon: 'seat' },
  { name: 'mine', to: '/mine', label: '我的', icon: 'user' },
]

// Route name → tab index. This is the ONLY thing TabBar computes for glass
// sync; it never touches the renderer (see migration-docs/09 §9.1).
const TAB_INDEX = { home: 0, book: 1, mine: 2 }
const selectedIndex = computed(() => TAB_INDEX[route.name] ?? 0)

const navEl = ref(null)
const { active: glassEnabled, pending, start, move, finish, filterClick } =
  useGlassStageTabBar(navEl, selectedIndex, index => router.push(tabs[index].to))
</script>

<template>
  <nav ref="navEl" class="tabbar" :class="{ 'tabbar--glass': glassEnabled, 'tabbar--pending': pending }">
    <span class="safe-inset" aria-hidden="true"></span>
    <router-link
      v-for="tab in tabs"
      :key="tab.name"
      :to="tab.to"
      class="tab"
      @pointerdown="start"
      @pointermove="move"
      @pointerup="finish($event)"
      @pointercancel="finish($event, true)"
      @lostpointercapture="finish($event, true)"
      @click.capture="filterClick"
      @dragstart.prevent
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

/* S3 glass mode: DOM keeps icons/labels/clicks; background is transparent so
   the canvas under it shows through. Horizontal padding 40px == glassX (36 +
   GLASS_PAD 4) so measured tab rects align with the glass content area.
   Remove this class (glassEnabled=false) to roll back completely. */
/* A position-only inset change does not resize the fixed nav itself. */
.safe-inset {
  position: absolute;
  width: 0;
  height: env(safe-area-inset-bottom, 0px);
  pointer-events: none;
}

.tabbar--pending,
.tabbar--glass {
  bottom: calc(env(safe-area-inset-bottom, 0px) + var(--dock-lift));
  height: 64px;
  padding: 6px 40px;
  border-top: 0;
}

.tabbar--glass {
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

.tabbar--glass .tab {
  touch-action: pan-y;
  user-select: none;
  -webkit-touch-callout: none;
}

.tab.active {
  font-weight: 600;
  color: var(--primary);
}
</style>
