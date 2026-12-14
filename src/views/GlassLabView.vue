<script setup>
import { ref } from 'vue'
import { useRouter } from 'vue-router'
import TopBar from '../components/TopBar.vue'
import GlassLabCanvas from '../liquid-glass/components/GlassLabCanvas.vue'

const router = useRouter()

const info = ref(null)
const lastError = ref('')
const disposedState = ref(null)

function goHome() {
  router.replace('/')
}

function onReady(host) {
  const snapshot = host.inspect()
  info.value = snapshot
  console.log('[glass-lab] renderer ready:', snapshot)
  if (snapshot.programCount !== 19 || snapshot.linkedProgramCount !== 19) {
    console.error(
      '[glass-lab] program check FAILED:',
      snapshot.programs.filter((p) => !p.exists || !p.linked),
    )
  }
}

function onDisposed(state) {
  disposedState.value = state
  console.log('[glass-lab] disposed state:', state)
}

function onError(err) {
  lastError.value = String(err && err.message ? err.message : err)
}
</script>

<template>
  <div class="page glass-lab">
    <TopBar title="Liquid Glass Lab" sub="P0 独立运行验证" back />

    <div class="lab-body">
      <GlassLabCanvas @ready="onReady" @disposed="onDisposed" @error="onError" />

      <p v-if="lastError" class="lab-error">{{ lastError }}</p>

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
