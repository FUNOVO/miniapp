// Global Sunset Ivory (日落鱼肚白) background for the WebGL Scene.
//
// The background is a persistent, app-level visual layer owned by the global
// Glass Stage (never registered/unregistered per route). It is built from the
// existing S2-B `plain-rect` gradient shader path (no new textures/FBOs, no
// vendor changes):
//   1. base warm white (#F5F5F0)
//   2. upper-right pale apricot radial glow (#F2D9B8 -> #F7EDE0 -> alpha 0)
//   3. lower-left pale champagne radial glow (#E9C69D -> #F7EDE0 -> alpha 0)
// The owner is registered in the `scene` layer first (lowest seq) so it is
// drawn underneath every page surface and all glass-shape elements sample it
// through the internal Scene FBO.

export const SUNSET_IVORY_OWNER_ID = 'global:sunset-ivory-background'
export const SUNSET_IVORY_LAYER = 'scene'

export const SUNSET_IVORY = Object.freeze({
  base: [245 / 255, 245 / 255, 240 / 255],        // #F5F5F0
  ivory: [247 / 255, 237 / 255, 224 / 255],       // #F7EDE0
  apricot: [242 / 255, 217 / 255, 184 / 255],     // #F2D9B8
  champagne: [233 / 255, 198 / 255, 157 / 255],   // #E9C69D
})

function makeBackgroundRectElement(id, rect) {
  return {
    id,
    kind: 'plain-rect',
    rect,
    cornerRadius: 0,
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
    // Viewport-fixed background: renderer scroll does not move it; no seams
    // or repetition as page content height changes.
    scroll: false,
    useContinuousSdf: false,
    independentBackdrop: false,
  }
}

/**
 * Build the three Scene elements for a viewport of `width` x `height` CSS px.
 * All layers share the same full-viewport rect; the glows are radial gradient
 * plain-rects alpha-composited over the opaque warm-white base.
 */
export function buildSunsetIvoryElements(width, height) {
  const rect = { x: 0, y: 0, w: width, h: height }
  const { base, ivory, apricot, champagne } = SUNSET_IVORY

  const baseEl = {
    ...makeBackgroundRectElement(`${SUNSET_IVORY_OWNER_ID}:base`, rect),
    plainRect: { color: [...base, 1] },
  }

  const topRightGlow = {
    ...makeBackgroundRectElement(`${SUNSET_IVORY_OWNER_ID}:glow-top-right`, rect),
    plainRect: {
      color: [...apricot, 1],
      gradient: {
        type: 'radial',
        center: [0.86, 0.06],
        radius: [0.92, 0.60],
        stops: [
          { offset: 0, color: [...apricot, 0.42] },
          { offset: 0.52, color: [...ivory, 0.18] },
          { offset: 1, color: [...ivory, 0] },
        ],
      },
    },
  }

  const bottomLeftGlow = {
    ...makeBackgroundRectElement(`${SUNSET_IVORY_OWNER_ID}:glow-bottom-left`, rect),
    plainRect: {
      color: [...champagne, 1],
      gradient: {
        type: 'radial',
        center: [0.14, 0.94],
        radius: [0.96, 0.68],
        stops: [
          { offset: 0, color: [...champagne, 0.30] },
          { offset: 0.52, color: [...ivory, 0.14] },
          { offset: 1, color: [...ivory, 0] },
        ],
      },
    },
  }

  // Order = bottom -> top: warm-white base, then the two soft ambient glows.
  return [baseEl, topRightGlow, bottomLeftGlow]
}

/**
 * Controller for the single persistent global background owner. It lives for
 * the lifetime of the Glass Stage (App-level); route switches must not call
 * release/sync. Only viewport size changes update the element rects.
 */
export function createSunsetIvoryBackgroundController(service) {
  let registered = false
  let lastSizeKey = ''

  function readSize() {
    if (!service || !service.available) return null
    const viewport = service.getViewport()
    if (!viewport) return null
    const stageRect = viewport.stageRect
    const width = stageRect ? Number(stageRect.width) : Number(viewport.cssWidth)
    const height = stageRect ? Number(stageRect.height) : Number(viewport.cssHeight)
    if (!(width > 0) || !(height > 0)) return null
    return { width, height }
  }

  function sync() {
    const size = readSize()
    if (!size) return false
    const key = `${Math.round(size.width * 100) / 100}x${Math.round(size.height * 100) / 100}`
    if (registered && key === lastSizeKey) return true
    const elements = buildSunsetIvoryElements(size.width, size.height)
    try {
      if (!registered) {
        const ok = service.register(SUNSET_IVORY_OWNER_ID, {
          layer: SUNSET_IVORY_LAYER,
          elements,
        })
        if (!ok) throw new Error('global background register returned false')
        registered = true
      } else {
        const ok = service.update(SUNSET_IVORY_OWNER_ID, elements)
        if (!ok) throw new Error('global background update returned false')
      }
      lastSizeKey = key
      return true
    } catch (err) {
      console.error('[sunset-ivory] background registration failed:', err)
      return false
    }
  }

  function release() {
    if (!registered) return
    registered = false
    lastSizeKey = ''
    if (!service) return
    try {
      service.unregister(SUNSET_IVORY_OWNER_ID)
    } catch (err) {
      console.error('[sunset-ivory] background unregistration failed:', err)
    }
  }

  return {
    sync,
    release,
    get registered() {
      return registered
    },
  }
}
