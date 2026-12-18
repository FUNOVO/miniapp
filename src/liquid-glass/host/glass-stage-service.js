import { reactive } from 'vue'

// S1-C: stable Vue provide/inject service for future glass owners.
// The injected object exposes ONLY the small API below. The Host, renderer,
// WebGL context and canvas remain private to GlassRendererHost/GlassStage.

export const GLASS_STAGE_SERVICE = Symbol('glass-stage-service')

// Binding functions are kept off the injected object via a WeakMap, so a
// business component cannot rebind the service or reach the Host.
const BINDINGS = new WeakMap()

function setStatusFromSnapshot(state, snapshot) {
  state.status = snapshot && snapshot.status ? snapshot.status : 'unavailable'
  state.available = !!(
    snapshot &&
    snapshot.initialized &&
    !snapshot.failed &&
    !snapshot.disposed &&
    !snapshot.contextLost
  )
  state.failurePhase = snapshot ? snapshot.failurePhase || null : null
  state.failureMessage = snapshot ? snapshot.failureMessage || null : null
}

export function createGlassStageService(options = {}) {
  const state = reactive({
    status: options.status || 'idle',
    available: false,
    failurePhase: null,
    failureMessage: null,
  })
  let api = null

  const service = {
    get status() {
      return state.status
    },
    get available() {
      return state.available
    },
    register(ownerId, config) {
      if (!api || !state.available) return false
      return !!api.register(ownerId, config)
    },
    update(ownerId, elements) {
      if (!api || !state.available) return false
      return !!api.update(ownerId, elements)
    },
    unregister(ownerId) {
      if (!api || !state.available) return false
      return !!api.unregister(ownerId)
    },
    dragTab(phase, x) {
      return api && state.available ? api.dragTab(phase, x) : null
    },
    selectTab(index) {
      return !!(api && state.available && api.selectTab(index))
    },
    getRegistrySnapshot() {
      if (!api || !state.available) return null
      return api.getRegistrySnapshot()
    },
    getViewport() {
      if (!api || !state.available) return null
      return api.getViewport()
    },
    getStatus() {
      return {
        status: state.status,
        available: state.available,
        failurePhase: state.failurePhase,
        failureMessage: state.failureMessage,
      }
    },
  }

  BINDINGS.set(service, {
    bind(host) {
      api = {
        register: (ownerId, config) => host.register(ownerId, config),
        update: (ownerId, elements) => host.update(ownerId, elements),
        unregister: (ownerId) => host.unregister(ownerId),
        dragTab: (phase, x) => host.dragTab(phase, x),
        selectTab: (index) => host.selectTab(index),
        getRegistrySnapshot: () => host.getRegistrySnapshot(),
        getViewport: () => host.getViewport(),
      }
      setStatusFromSnapshot(state, host.snapshot())
    },
    setStatus(snapshot) {
      setStatusFromSnapshot(state, snapshot)
    },
    unbind(snapshot) {
      api = null
      state.status = 'unavailable'
      state.available = false
      state.failurePhase = snapshot ? snapshot.failurePhase || null : null
      state.failureMessage = snapshot ? snapshot.failureMessage || null : null
    },
  })
  return service
}

export function bindGlassStageService(service, host) {
  const bindings = service && BINDINGS.get(service)
  if (bindings) bindings.bind(host)
}

export function updateGlassStageServiceStatus(service, snapshot) {
  const bindings = service && BINDINGS.get(service)
  if (bindings) bindings.setStatus(snapshot)
}

export function unbindGlassStageService(service, snapshot) {
  const bindings = service && BINDINGS.get(service)
  if (bindings) bindings.unbind(snapshot)
}
