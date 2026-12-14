<script setup>
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { createRendererHost } from '../adapter/renderer-host.js'

const emit = defineEmits(['ready', 'disposed', 'error'])

const stageRef = ref(null)
const canvasRef = ref(null)

let host = null
let ro = null

onMounted(() => {
  try {
    host = createRendererHost(canvasRef.value, { maxDpr: 2, blurDownsample: 4 })
  } catch (err) {
    console.error('[glass-lab] createRendererHost failed:', err)
    emit('error', err)
    return
  }
  emit('ready', host)

  ro = new ResizeObserver(() => {
    if (!host || !stageRef.value) return
    const r = stageRef.value.getBoundingClientRect()
    if (r.width > 0 && r.height > 0) host.resize(r.width, r.height)
  })
  ro.observe(stageRef.value)
})

onBeforeUnmount(() => {
  if (ro) {
    ro.disconnect()
    ro = null
  }
  if (host) {
    const state = host.dispose()
    console.log('[glass-lab] disposed:', state)
    emit('disposed', state)
    host = null
  }
})

defineExpose({
  getHost: () => host,
})
</script>

<template>
  <div ref="stageRef" class="lg-stage">
    <canvas ref="canvasRef" class="lg-canvas" />
  </div>
</template>

<style scoped>
.lg-stage {
  position: relative;
  width: 100%;
  height: 420px;
  border-radius: 16px;
  overflow: hidden;
  background: #0b1f1a;
  touch-action: none;
}
.lg-canvas {
  display: block;
  width: 100%;
  height: 100%;
  touch-action: none;
}
</style>
