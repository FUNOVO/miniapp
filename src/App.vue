<script setup>
import { provide } from 'vue'
import { useRoute } from 'vue-router'
import TabBar from './components/TabBar.vue'
import ToastHost from './components/ToastHost.vue'
import GlassStage from './liquid-glass/components/GlassStage.vue'
import {
  GLASS_STAGE_SERVICE,
  createGlassStageService,
} from './liquid-glass/host/glass-stage-service.js'

const route = useRoute()

// S1-A rollback switch: VITE_GLASS_STAGE=0 disables the global Stage without
// touching pages or the P1-2 TabBar canvas. App-level mount = created once for
// the whole app lifetime; route switches never remount it.
const glassStageEnabled = import.meta.env.VITE_GLASS_STAGE !== '0'

// S1-C: one stable service object for the whole app lifetime. GlassStage binds
// its restricted API on mount; future page components inject this object only.
const stageService = createGlassStageService({
  status: glassStageEnabled ? 'idle' : 'disabled',
})
provide(GLASS_STAGE_SERVICE, stageService)
</script>

<template>
  <div class="app-shell">
    <GlassStage v-if="glassStageEnabled" :service="stageService" />
    <router-view />
    <TabBar v-if="route.name && !route.meta.hideTab" />
    <ToastHost />
  </div>
</template>
