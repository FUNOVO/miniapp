<script setup>
import AppIcon from './AppIcon.vue'

defineProps({
  icon: { type: String, default: 'seat' },
  title: { type: String, default: '暂无内容' },
  sub: { type: String, default: '' },
})
</script>

<template>
  <div class="empty">
    <div class="empty-icon">
      <AppIcon :name="icon" :size="30" />
    </div>
    <p class="empty-title">{{ title }}</p>
    <p v-if="sub" class="empty-sub">{{ sub }}</p>
    <slot />
  </div>
</template>

<style scoped>
.empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 42px 20px;
  text-align: center;
}

.empty-icon {
  display: grid;
  place-items: center;
  width: 66px;
  height: 66px;
  margin-bottom: 14px;
  color: var(--primary);
  background: var(--primary-soft);
  border-radius: 22px;
}

.empty-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--ink-2);
}

.empty-sub {
  max-width: 240px;
  margin-top: 6px;
  font-size: 12px;
  line-height: 1.6;
  color: var(--muted);
}
</style>
