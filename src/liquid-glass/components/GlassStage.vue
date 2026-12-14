<script setup>
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { GlassRendererHost } from '../host/GlassRendererHost.js'
import {
  bindGlassStageService,
  unbindGlassStageService,
  updateGlassStageServiceStatus,
} from '../host/glass-stage-service.js'

const props = defineProps({
  /** Stable service object provided by App.vue; never contains renderer/gl. */
  service: { type: Object, default: null },
})

// S1-A/S1-C global Glass Stage: app-level singleton DOM container + the single
// GlassRendererHost. Holds no business state and never receives/unwraps the
// renderer; it binds a restricted API onto the provided Stage service.
const surfaceRef = ref(null)
const status = ref('idle')
const failurePhase = ref(null)

// S1-A: the Stage must not paint a full-screen visual output yet (the canvas
// is opaque alpha:false and page-layer is not migrated). `visible` stays false
// so `.glass-stage` is `visibility:hidden`; S2/S3 will switch it on together
// with page-layer z-order work. Geometry/position already follow doc 10.
const visible = ref(false)

let host = null

function publishProbe() {
  if (!import.meta.env.DEV || !host) return
  // DEV-only read-only debug probe, never a business API and never exposes
  // the renderer / WebGL context.
  window.__glassStage = {
    snapshot: () => host.snapshot(),
    get state() {
      return status.value
    },
  }
}

function onStateChange(snapshot) {
  status.value = snapshot.status
  failurePhase.value = snapshot.failurePhase
  updateGlassStageServiceStatus(props.service, snapshot)
  if (!import.meta.env.DEV) return
  if (snapshot.status === 'ready') {
    console.log('[glass-stage] ready', {
      dpr: snapshot.dpr,
      blurDownsample: snapshot.blurDownsample,
      cssSize: snapshot.cssSize,
      canvasPixelSize: snapshot.canvasPixelSize,
      fboSize: snapshot.fboSize,
      programs: snapshot.programs,
      glRenderer: snapshot.glInfo && snapshot.glInfo.glRenderer,
      initDurationMs: snapshot.stats.initDurationMs,
    })
  } else if (snapshot.status === 'failed' || snapshot.status === 'context-lost') {
    console.error(`[glass-stage] ${snapshot.status}`, {
      phase: snapshot.failurePhase,
      message: snapshot.failureMessage,
    })
  }
}

onMounted(() => {
  try {
    host = new GlassRendererHost({
      surface: surfaceRef.value,
      maxDpr: 2,
      blurDownsample: 4,
      onStateChange,
    })
    host.init()
    // Bind only the restricted facade; renderer/gl are never passed out.
    bindGlassStageService(props.service, host)
    publishProbe()
  } catch (err) {
    // Host.init() never throws, but the Stage must stay safe even if it did:
    // a Stage failure must never affect pages or the P1-2 TabBar.
    console.error('[glass-stage] unexpected init error:', err)
    status.value = 'failed'
    failurePhase.value = 'stage-init'
    updateGlassStageServiceStatus(props.service, {
      status: 'failed',
      failurePhase: 'stage-init',
      failureMessage: String((err && err.message) || err),
    })
  }
})

onBeforeUnmount(() => {
  if (host) {
    let snap = null
    try {
      snap = host.dispose()
      if (import.meta.env.DEV) {
        console.log('[glass-stage] disposed', {
          stats: snap.stats,
          status: snap.status,
        })
      }
    } catch (err) {
      console.error('[glass-stage] dispose failed:', err)
    }
    unbindGlassStageService(props.service, snap)
    host = null
  } else {
    unbindGlassStageService(props.service, null)
  }
  if (import.meta.env.DEV) delete window.__glassStage
})
</script>

<template>
  <div
    class="glass-stage"
    :class="{ 'glass-stage--visible': visible && status === 'ready' }"
    :data-glass-stage-state="status"
    :data-glass-stage-visible="visible && status === 'ready' ? '1' : '0'"
    :data-glass-stage-failure="failurePhase || ''"
    aria-hidden="true"
  >
    <div ref="surfaceRef" class="stage-surface"></div>
  </div>
</template>

<style scoped>
/* Global Stage geometry per migration-docs/10 §4.1 / §6.2:
   fixed, centered, width min(100vw, 460px), full dynamic viewport height,
   z-index 0 (under page visuals), never intercepts pointer input.
   visibility:hidden is the S1-A default (no visual output yet). */
.glass-stage {
  position: fixed;
  top: 0;
  left: 50%;
  z-index: 0;
  width: min(100vw, 460px);
  height: 100vh;
  height: 100dvh;
  transform: translateX(-50%);
  visibility: hidden;
  pointer-events: none;
}

.glass-stage--visible {
  visibility: visible;
}

.stage-surface {
  position: relative;
  width: 100%;
  height: 100%;
  pointer-events: none;
}
</style>
