<script setup>
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { createRendererHost } from '../adapter/renderer-host.js'

const emit = defineEmits(['ready', 'disposed', 'error', 'pointer'])

const stageRef = ref(null)
const canvasRef = ref(null)

let host = null
let ro = null

function localPos(e) {
  const canvas = canvasRef.value
  const rect = canvas.getBoundingClientRect()
  // CSS pixels relative to the canvas top-left (NOT multiplied by dpr) —
  // this is the coordinate space renderer.setPressed expects.
  return { x: e.clientX - rect.left, y: e.clientY - rect.top }
}

function onPointerDown(e) {
  const { x, y } = localPos(e)
  emit('pointer', { type: 'down', x, y, pointerId: e.pointerId, pointerType: e.pointerType })
}

function onPointerMove(e) {
  const { x, y } = localPos(e)
  emit('pointer', { type: 'move', x, y, pointerId: e.pointerId, pointerType: e.pointerType })
}

function onPointerEnd(e) {
  const { x, y } = localPos(e)
  emit('pointer', { type: e.type === 'pointerup' ? 'up' : e.type === 'pointercancel' ? 'cancel' : 'leave', x, y, pointerId: e.pointerId, pointerType: e.pointerType })
}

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
    <canvas
      ref="canvasRef"
      class="lg-canvas"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="onPointerEnd"
      @pointercancel="onPointerEnd"
      @pointerleave="onPointerEnd"
    />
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
