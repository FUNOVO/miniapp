<script setup>
import { computed } from 'vue'

const props = defineProps({
  items: { type: Array, default: () => [] },
})

const text = computed(() =>
  (props.items || [])
    .map((item) => `${item.title}${item.content ? '：' + item.content : ''}`)
    .join('　·　'),
)
</script>

<template>
  <div v-if="items.length" class="notice-bar" role="status" aria-label="公告">
    <span class="tag">公告</span>
    <div class="viewport">
      <div class="track">
        <span>{{ text }}</span>
        <span>{{ text }}</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.notice-bar {
  display: flex;
  gap: 8px;
  align-items: center;
  padding: 8px 14px;
  overflow: hidden;
  font-size: 12px;
  color: #8a5a12;
  background: #fff8e8;
  border-bottom: 1px solid #f3e2c0;
}

.tag {
  flex: none;
  padding: 2px 7px;
  font-size: 11px;
  font-weight: 600;
  color: #fff;
  background: var(--accent);
  border-radius: 999px;
}

.viewport {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
}

.track {
  display: inline-flex;
  white-space: nowrap;
  animation: notice-scroll 26s linear infinite;
}

.track span {
  padding-right: 48px;
}

/* 两份内容首尾相接，位移 -50% 正好接上，开始时文字就在视野里 */
@keyframes notice-scroll {
  from {
    transform: translateX(0);
  }
  to {
    transform: translateX(-50%);
  }
}

@media (prefers-reduced-motion: reduce) {
  .track {
    animation: none;
  }
}
</style>
