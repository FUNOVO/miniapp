<script setup>
import { useRoute } from 'vue-router'
import TabBar from './components/TabBar.vue'
import ToastHost from './components/ToastHost.vue'
import GlassStage from './liquid-glass/components/GlassStage.vue'

const route = useRoute()

// S1-A rollback switch: VITE_GLASS_STAGE=0 disables the global Stage without
// touching pages or the P1-2 TabBar canvas. App-level mount = created once for
// the whole app lifetime; route switches never remount it.
const glassStageEnabled = import.meta.env.VITE_GLASS_STAGE !== '0'
</script>

<template>
  <div class="app-shell">
    <GlassStage v-if="glassStageEnabled" />
    <router-view />
    <TabBar v-if="!route.meta.hideTab" />
    <ToastHost />
  </div>
</template>
