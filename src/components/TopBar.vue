<script setup>
import { useRouter } from 'vue-router'
import AppIcon from './AppIcon.vue'

defineProps({
  title: { type: String, default: '' },
  sub: { type: String, default: '' },
  back: { type: Boolean, default: false },
})

const router = useRouter()

function goBack() {
  if (window.history.length > 1) router.back()
  else router.replace('/')
}
</script>

<template>
  <header class="topbar">
    <button v-if="back" class="icon-btn" type="button" aria-label="返回" @click="goBack">
      <AppIcon name="back" :size="20" />
    </button>
    <div class="titles">
      <h1>{{ title }}</h1>
      <p v-if="sub">{{ sub }}</p>
    </div>
    <div class="topbar-slot">
      <slot />
    </div>
  </header>
</template>

<style scoped>
.topbar {
  position: sticky;
  top: 0;
  z-index: 20;
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 58px;
  padding: 8px 16px;
  background: rgba(244, 246, 243, 0.9);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  border-bottom: 1px solid rgba(228, 233, 227, 0.7);
}

.icon-btn {
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  margin-left: -6px;
  border-radius: 10px;
  color: var(--ink-2);
}

.icon-btn:active {
  background: var(--primary-soft);
}

.titles {
  flex: 1;
  min-width: 0;
}

.titles h1 {
  font-size: 17px;
  font-weight: 700;
  letter-spacing: 0.2px;
}

.titles p {
  margin-top: 1px;
  overflow: hidden;
  font-size: 11px;
  color: var(--muted);
  white-space: nowrap;
  text-overflow: ellipsis;
}

.topbar-slot {
  display: flex;
  align-items: center;
}
</style>
