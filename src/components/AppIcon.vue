<script setup>
import { computed } from 'vue'

const props = defineProps({
  name: { type: String, required: true },
  size: { type: [Number, String], default: 20 },
})

const ICONS = {
  home: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5.5 9.5V21h13V9.5"/><path d="M9.5 21v-6h5v6"/>',
  seat: '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M9 4.5v15M15 4.5v15M3.5 12h17"/>',
  user: '<circle cx="12" cy="8" r="3.5"/><path d="M4.8 20c.8-3.6 3.7-5.8 7.2-5.8s6.4 2.2 7.2 5.8"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  pin: '<path d="M12 21s6.5-5.6 6.5-10.5a6.5 6.5 0 1 0-13 0C5.5 15.4 12 21 12 21Z"/><circle cx="12" cy="10.5" r="2.3"/>',
  chevron: '<path d="m9 5 7 7-7 7"/>',
  back: '<path d="M15 5 8 12l7 7"/>',
  calendar:
    '<rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M8 3v4M16 3v4M3.5 10h17"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  shield:
    '<path d="M12 3.2 19 6v6c0 4.5-3 7.6-7 8.8-4-1.2-7-4.3-7-8.8V6l7-2.8Z"/><path d="m9 12 2.2 2.2L15.5 10"/>',
  book: '<path d="M20 3.5H6.8A2.8 2.8 0 0 0 4 6.3v13.4a2.8 2.8 0 0 1 2.8-2.4H20V3.5Z"/><path d="M8 8h8M8 11.5h5"/>',
  bolt: '<path d="M13 3 5 13.5h5.5L11 21l8-10.5h-5.5L13 3Z"/>',
  qr: '<rect x="3.5" y="3.5" width="6.5" height="6.5" rx="1"/><rect x="14" y="3.5" width="6.5" height="6.5" rx="1"/><rect x="3.5" y="14" width="6.5" height="6.5" rx="1"/><path d="M14 14h2.5v2.5H14z" fill="currentColor" stroke="none"/><path d="M18.5 14H20M14 19v1h3M19 18v3"/>',
  logout:
    '<path d="M14 4h4.5A1.5 1.5 0 0 1 20 5.5v13a1.5 1.5 0 0 1-1.5 1.5H14"/><path d="M10 8 6 12l4 4M6 12h9"/>',
  info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5M12 8h.01"/>',
  trash: '<path d="M4 7h16M9.5 7V4.5h5V7M6 7l1 13h10l1-13"/>',
}

const inner = computed(() => ICONS[props.name] || '')
</script>

<template>
  <svg
    class="app-icon"
    :width="size"
    :height="size"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.8"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
    v-html="inner"
  />
</template>

<style scoped>
.app-icon {
  display: inline-block;
  flex: none;
  vertical-align: -0.18em;
}
</style>
