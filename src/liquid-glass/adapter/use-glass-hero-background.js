import { inject, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { GLASS_STAGE_SERVICE } from '../host/glass-stage-service.js'

// S2-B adapter: moves the Home hero's CSS gradient background into the global
// WebGL Scene so the S2-A stats glass card refracts the REAL hero gradient
// through the renderer's internal Scene FBO (no DOM capture, no external
// image upload).
//
// The hero CSS background is a stack of two gradients:
//   radial-gradient(120% 90% at 88% 0%, rgba(226,163,60,.34), transparent 55%)
//   linear-gradient(150deg, #119a8c 0%, #0f766e 46%, #0b5751 100%)
// We reproduce the gradients with two plain-rect surfaces under one
// hero owner (drawn in order): linear base first, radial amber overlay second.
// The DOM element keeps all text/buttons/interaction; only its CSS background
// is handed over while the `data-glass-scene="on"` attribute is present, so
// removing the attribute restores the original CSS gradient as the fallback.
//
// Coordinates follow the S2-A / migration-docs/10 §7.1 convention: hero is a
// scrolling page element, stored in document coordinates with `scroll: true`.
// The renderer derives the screen y as `rect.y - scrollY`, so scrolling needs
// no re-registration.

const HERO_BASE_COLOR = [15 / 255, 118 / 255, 110 / 255, 1]

const HERO_CORNER_RADII = [0, 0, 30, 30]

function makeSurfaceBase(id, rect) {
  return {
    id,
    kind: 'plain-rect',
    rect,
    cornerRadius: 30,
    refractionHeight: 0,
    refractionAmount: 0,
    depthEffect: false,
    chromaticAberration: false,
    blurRadius: 0,
    saturation: 1,
    brightness: 0,
    contrast: 1,
    tintColor: [0, 0, 0, 0],
    surfaceColor: [0, 0, 0, 0],
    highlight: null,
    outerShadow: null,
    innerShadow: null,
    label: '',
    labelColor: [0, 0, 0, 1],
    showChevron: false,
    isInteractive: false,
    scroll: true,
    // Analytic rounded-rect SDF; per-corner radii are set below (CSS
    // border-radius: 0 0 30px 30px).
    useContinuousSdf: false,
    independentBackdrop: false,
  }
}

function buildHeroElements(viewport, rect, ownerId) {
  const x = rect.left - viewport.stageRect.left
  const y = rect.top + (window.scrollY || 0) - viewport.stageRect.top
  const w = rect.width
  const h = rect.height
  const geometry = { x, y, w, h }

  const linear = {
    ...makeSurfaceBase(`${ownerId}:linear`, geometry),
    plainRect: {
      color: HERO_BASE_COLOR,
      cornerRadii: HERO_CORNER_RADII,
      gradient: {
        type: 'linear',
        angleDeg: 150,
        stops: [
          { offset: 0, color: [17 / 255, 154 / 255, 140 / 255, 1] },
          { offset: 0.46, color: [15 / 255, 118 / 255, 110 / 255, 1] },
          { offset: 1, color: [11 / 255, 87 / 255, 81 / 255, 1] },
        ],
      },
    },
  }

  const radial = {
    ...makeSurfaceBase(`${ownerId}:radial`, geometry),
    plainRect: {
      color: HERO_BASE_COLOR,
      cornerRadii: HERO_CORNER_RADII,
      gradient: {
        type: 'radial',
        // CSS: 120% 90% at 88% 0%
        center: [0.88, 0],
        radius: [1.2, 0.9],
        // "transparent" = same amber hue with alpha 0 (matches modern CSS
        // premultiplied gradient interpolation, avoids a dark/grey fringe).
        stops: [
          { offset: 0, color: [226 / 255, 163 / 255, 60 / 255, 0.34] },
          { offset: 0.55, color: [226 / 255, 163 / 255, 60 / 255, 0] },
        ],
      },
    },
  }

  // Match the content-box ::after ring (260px + two 34px borders).
  // Three stops per surface: complementary ramps keep the band nearly flat.
  const inner = 130
  const outer = inner + 34
  const radius = outer + 0.5
  function ringRamp(id, peak) {
    return {
      ...makeSurfaceBase(`${ownerId}:ring-${id}`, geometry),
      plainRect: {
        color: HERO_BASE_COLOR,
        cornerRadii: HERO_CORNER_RADII,
        gradient: {
          type: 'radial',
          center: [1 - (outer - 70) / w, 1 - (outer - 110) / h],
          radius: [radius / w, radius / h],
          stops: [
            { offset: (inner - 0.5) / radius, color: [1, 1, 1, 0] },
            { offset: peak / radius, color: [1, 1, 1, 0.07] },
            { offset: 1, color: [1, 1, 1, 0] },
          ],
        },
      },
    }
  }

  return [linear, radial, ringRamp('inner', inner + 0.5), ringRamp('outer', outer - 0.5)]
}

export function useGlassHeroBackground(elRef, options = {}) {
  const service = inject(GLASS_STAGE_SERVICE, null)
  const ownerId = options.ownerId
  const layer = options.layer || 'scene'

  const active = ref(false)
  let registered = false
  let observer = null

  function measure() {
    const el = elRef.value
    if (!el || !service || !service.available) return
    const viewport = service.getViewport()
    if (!viewport || !viewport.stageRect) return
    const rect = el.getBoundingClientRect()
    if (!(rect.width > 0) || !(rect.height > 0)) return
    const elements = buildHeroElements(viewport, rect, ownerId)
    try {
      if (!registered) {
        service.register(ownerId, { layer, elements })
        registered = true
      } else {
        service.update(ownerId, elements)
      }
      el.setAttribute('data-glass-scene', 'on')
      active.value = true
    } catch (err) {
      console.error('[glass-hero] scene registration failed:', err)
      release()
    }
  }

  /** Remove the WebGL surface and restore the original CSS gradient. */
  function release() {
    const el = elRef.value
    if (el) el.removeAttribute('data-glass-scene')
    active.value = false
    if (!registered) return
    registered = false
    if (!service) return
    try {
      service.unregister(ownerId)
    } catch (err) {
      console.error('[glass-hero] scene unregistration failed:', err)
    }
  }

  function onWindowResize() {
    measure()
  }

  function observeTargets(observer, el) {
    let node = el
    while (node && node !== document.documentElement) {
      try {
        observer.observe(node, { box: 'border-box' })
      } catch (e) {
        observer.observe(node)
      }
      if (node === document.body) break
      node = node.parentElement
    }
  }

  onMounted(() => {
    measure()
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => measure())
      // Observe the hero box AND its ancestor chain (border-box) so layout
      // shifts caused by content above/inside the hero (e.g. NoticeBar
      // appearing, padding/height changes) re-measure even when the viewport
      // / body min-height does not change size.
      if (elRef.value) observeTargets(observer, elRef.value)
    }
    if (typeof window !== 'undefined') window.addEventListener('resize', onWindowResize, false)
  })

  onBeforeUnmount(() => {
    if (observer) {
      observer.disconnect()
      observer = null
    }
    if (typeof window !== 'undefined') window.removeEventListener('resize', onWindowResize, false)
    release()
  })

  if (service) {
    watch(
      () => service.available,
      (available) => {
        if (available) measure()
        else release()
      },
    )
  }

  return { active, measure, release }
}
