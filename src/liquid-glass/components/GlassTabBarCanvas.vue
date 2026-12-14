<script setup>
import { computed, ref } from 'vue'
import { HEADROOM, useGlassTabBar } from '../adapter/use-glass-tabbar.js'

const props = defineProps({
  /** Measured rects from the DOM tab bar: {bar:{left,top,width,height}, tabs:[...]} */
  layout: { type: Object, required: true },
  /** Route-derived tab index (home/book/mine → 0/1/2). */
  selectedIndex: { type: Number, default: 0 },
})

const emit = defineEmits(['error'])

const canvasRef = ref(null)
const { ready } = useGlassTabBar(canvasRef, () => props.layout, {
  selectedIndex: () => props.selectedIndex,
  onError: (err, phase) => {
    emit('error', {
      phase,
      message: String((err && err.message) || err),
    })
  },
})

// Canvas is fixed and positioned from the MEASURED bar rect. It sits UNDER the
// DOM tab bar (z 99 vs 100) and never receives pointer events.
const canvasStyle = computed(() => {
  const bar = props.layout && props.layout.bar
  if (!bar) return { display: 'none' }
  return {
    left: `${bar.left}px`,
    top: `${bar.top - HEADROOM}px`,
    width: `${bar.width}px`,
    height: `${bar.height + HEADROOM}px`,
    zIndex: 99,
    '--lg-headroom': `${HEADROOM}px`,
  }
})
</script>

<template>
  <canvas
    ref="canvasRef"
    class="glass-tabbar-canvas"
    :data-glass-ready="ready ? '1' : '0'"
    :style="canvasStyle"
  />
</template>

<style scoped>
.glass-tabbar-canvas {
  position: fixed;
  display: block;
  pointer-events: none;
  /* alpha:false makes this canvas OPAQUE. The top HEADROOM px are masked fully
     transparent so page content behind the band (e.g. BookView's .book-bar)
     is not covered by the opaque gradient. Tested in Chromium (Win):
     BookBar overlap 15.5px -> 0 visible occlusion. iOS Safari NOT yet verified.
     Side effect: future indicator press overflow into the band is clipped. */
  -webkit-mask-image: linear-gradient(
    to bottom,
    transparent 0,
    transparent var(--lg-headroom, 16px),
    #000 var(--lg-headroom, 16px)
  );
  mask-image: linear-gradient(
    to bottom,
    transparent 0,
    transparent var(--lg-headroom, 16px),
    #000 var(--lg-headroom, 16px)
  );
}
</style>
