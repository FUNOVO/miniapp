<script setup>
import { onBeforeUnmount, ref } from 'vue'
import { useRouter } from 'vue-router'
import TopBar from '../components/TopBar.vue'
import GlassLabCanvas from '../liquid-glass/components/GlassLabCanvas.vue'
import { createTestPattern } from '../liquid-glass/adapter/test-pattern.js'
import { buildP0Elements, P0_GLASS_ID } from '../liquid-glass/adapter/p0-elements.js'
import { LiquidGlassRenderer } from '../liquid-glass/vendor/renderer/index.ts'

const router = useRouter()

const info = ref(null)
const wallpaperInfo = ref(null)
const lastError = ref('')
const disposedState = ref(null)
const paused = ref(false)
const phase = ref(0)
const mode = ref('A1')
const pressInfo = ref({ pressed: false, pressure: 0 })
const canvasKey = ref(0)

let host = null
let pattern = null
let timer = null
let activePointerId = null

const TICK_MS = 500 // 2 Hz

function readWallpaperInfo() {
  const r = host && host.renderer
  if (!r) return null
  return {
    ready: r.wallpaperReady,
    size: [...r.wallpaperSize],
    version: r.wallpaperVersion,
    phase: pattern ? pattern.getPhase() : -1,
  }
}

function applyElements() {
  if (!host) return
  const r = host.renderer
  const elements = buildP0Elements(mode.value)
  r.setElements(elements)
  // Scene-reading glass caches its blurred backdrop by (element id, radius);
  // when scene content changes the cache must be cleared explicitly (upstream
  // find: setElements() does not invalidate backdropBlurCache).
  r.clearBackdropBlurCache()
  console.log('[glass-lab] elements set:', {
    mode: mode.value,
    ids: elements.map((e) => e.id),
    kinds: elements.map((e) => e.kind),
    glassIndependent: elements.find((e) => e.id === P0_GLASS_ID)?.independentBackdrop,
    hasState: r.buttonStates.has(P0_GLASS_ID),
  })
}

function tick() {
  if (!host || !pattern || paused.value) return
  pattern.update()
  phase.value = pattern.getPhase()
  // loadWallpaperFromSource() performs the full state update AND calls
  // requestRender() internally — do NOT call requestRender() again.
  host.renderer.loadWallpaperFromSource(pattern.canvas)
  wallpaperInfo.value = readWallpaperInfo()
  syncPress()
}

function syncPress() {
  if (!host) return
  const st = host.renderer.buttonStates.get(P0_GLASS_ID)
  if (!st) return
  pressInfo.value = { pressed: pressInfo.value.pressed, pressure: st.pressProgress }
}

function hitGlass(x, y) {
  const r = host && host.renderer
  const el = r && r.buttonConfigs.find((e) => e.id === P0_GLASS_ID)
  if (!el) return false
  const rect = el.rect
  return x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h
}

function onPointer(evt) {
  if (!host) return
  const r = host.renderer
  const st = r.buttonStates.get(P0_GLASS_ID)
  if (!st) return

  if (evt.type === 'down') {
    if (!hitGlass(evt.x, evt.y)) return
    activePointerId = evt.pointerId
    // Coordinates are canvas CSS px (top-left origin), NOT scaled by dpr.
    r.setPressed(P0_GLASS_ID, true, { x: evt.x, y: evt.y })
    pressInfo.value = { pressed: true, pressure: st.pressProgress }
    return
  }

  if (evt.type === 'move') {
    if (activePointerId === null || evt.pointerId !== activePointerId) return
    r.setDragPosition(P0_GLASS_ID, { x: evt.x, y: evt.y })
    return
  }

  // up / cancel / leave
  if (activePointerId === null) return
  activePointerId = null
  r.setPressed(P0_GLASS_ID, false)
  pressInfo.value = { pressed: false, pressure: st.pressProgress }
}

function onReady(h) {
  if (timer) {
    clearInterval(timer)
    timer = null
  }
  host = h
  const r = h.renderer

  // Pattern sized to the stage aspect so coverUv() maps ~1:1 (no crop).
  const aspect = r.cssWidth > 0 && r.cssHeight > 0 ? r.cssWidth / r.cssHeight : 1
  const pw = 512
  const ph = Math.max(64, Math.round(pw / aspect))
  pattern = createTestPattern({ width: pw, height: ph })

  r.loadWallpaperFromSource(pattern.canvas)
  wallpaperInfo.value = readWallpaperInfo()
  info.value = h.inspect()
  console.log('[glass-lab] renderer ready:', info.value)
  console.log('[glass-lab] wallpaper injected:', wallpaperInfo.value)

  applyElements()

  window.__glassLab = {
    host: h,
    renderer: r,
    LiquidGlassRenderer,
    getPattern: () => pattern,
  }

  timer = setInterval(tick, TICK_MS)
}

function togglePause() {
  paused.value = !paused.value
}

function rebuildRenderer() {
  // Remount GlassLabCanvas with a new key: old instance is unmounted
  // (host.dispose() + observers/listeners cleaned) before a new renderer is
  // constructed.
  canvasKey.value += 1
}

function toggleMode() {
  mode.value = mode.value === 'A1' ? 'A2' : 'A1'
  applyElements()
}

function onDisposed(state) {
  if (timer) {
    clearInterval(timer)
    timer = null
  }
  activePointerId = null
  disposedState.value = state
  console.log('[glass-lab] disposed state:', state)
}

function onError(err) {
  lastError.value = String(err && err.message ? err.message : err)
}

onBeforeUnmount(() => {
  if (timer) {
    clearInterval(timer)
    timer = null
  }
  activePointerId = null
  delete window.__glassLab
  host = null
  pattern = null
})
</script>

<template>
  <div class="page glass-lab">
    <TopBar title="Liquid Glass Lab" sub="P0 独立运行验证" back />

    <div class="lab-body">
      <GlassLabCanvas :key="canvasKey" @ready="onReady" @disposed="onDisposed" @error="onError" @pointer="onPointer" />

      <p v-if="lastError" class="lab-error">{{ lastError }}</p>

      <div class="lab-toolbar">
        <button class="lab-btn" type="button" @click="togglePause">
          {{ paused ? '恢复图案' : '暂停图案' }}
        </button>
        <button class="lab-btn" type="button" @click="toggleMode">
          采样路径: {{ mode === 'A1' ? 'A1 壁纸' : 'A2 场景' }}
        </button>
        <button class="lab-btn" type="button" @click="rebuildRenderer">
          重建渲染器
        </button>
        <span class="lab-hint">纹理 phase: {{ phase }}</span>
      </div>

      <section v-if="info" class="card lab-card">
        <h2>Renderer 信息</h2>
        <dl class="lab-grid">
          <dt>WebGL</dt><dd>{{ info.webglVersion }}</dd>
          <dt>gl.RENDERER</dt><dd>{{ info.glRenderer }}</dd>
          <dt>MAX_TEXTURE_IMAGE_UNITS</dt><dd>{{ info.maxTextureImageUnits }}</dd>
          <dt>MAX_TEXTURE_SIZE</dt><dd>{{ info.maxTextureSize }}</dd>
          <dt>Program</dt><dd>{{ info.linkedProgramCount }} / {{ info.programCount }} linked</dd>
          <dt>DPR</dt><dd>{{ info.dpr }}</dd>
          <dt>Canvas (device px)</dt><dd>{{ info.canvasPixelSize.join(' × ') }}</dd>
          <dt>FBO</dt><dd>{{ info.fboSize.join(' × ') }}</dd>
        </dl>
      </section>

      <section v-if="wallpaperInfo" class="card lab-card">
        <h2>纹理与采样路径</h2>
        <dl class="lab-grid">
          <dt>采样路径</dt><dd>{{ mode }}（{{ mode === 'A1' ? '玻璃采样注入的壁纸纹理' : '玻璃采样场景 FBO' }}）</dd>
          <dt>wallpaperReady</dt><dd>{{ wallpaperInfo.ready }}</dd>
          <dt>wallpaperSize</dt><dd>{{ wallpaperInfo.size.join(' × ') }}</dd>
          <dt>wallpaperVersion</dt><dd>{{ wallpaperInfo.version }}</dd>
          <dt>phase</dt><dd>{{ wallpaperInfo.phase }}</dd>
          <dt>按压</dt>
          <dd>{{ pressInfo.pressed ? '按下中' : '未按下' }}（pressProgress: {{ pressInfo.pressure.toFixed(3) }}）</dd>
        </dl>
      </section>
    </div>
  </div>
</template>

<style scoped>
.glass-lab {
  padding-bottom: 24px;
}
.lab-body {
  padding: 12px 14px 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.lab-error {
  color: var(--danger);
  font-size: 13px;
}
.lab-toolbar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
}
.lab-btn {
  padding: 8px 14px;
  border-radius: 10px;
  border: 1px solid var(--line);
  background: var(--surface);
  font-size: 13px;
  color: var(--ink);
}
.lab-hint {
  font-size: 12px;
  color: var(--muted);
}
.lab-card {
  padding: 14px;
}
.lab-card h2 {
  font-size: 15px;
  margin: 0 0 10px;
}
.lab-grid {
  display: grid;
  grid-template-columns: 170px 1fr;
  gap: 6px 10px;
  margin: 0;
  font-size: 12px;
}
.lab-grid dt {
  color: var(--muted);
}
.lab-grid dd {
  margin: 0;
  word-break: break-all;
}
</style>
