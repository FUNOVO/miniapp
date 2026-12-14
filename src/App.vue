<script setup>
import { useRoute } from 'vue-router'
import TabBar from './components/TabBar.vue'
import ToastHost from './components/ToastHost.vue'

const route = useRoute()
</script>

<template>
  <div class="app-shell">
    <router-view />
    <TabBar v-if="!route.meta.hideTab" />
    <ToastHost />
  </div>
</template>
