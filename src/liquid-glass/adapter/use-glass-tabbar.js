import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { createRendererHost } from './renderer-host.js'

// P1-1: static liquid-glass tab bar.
// Geometry follows upstream catalog/build-bottom-tabs.ts (floating capsule,
// TABS_PAD = 36, container 64, glass 56, GLASS_PAD 4) with one local addition:
// the canvas reserves HEADROOM px above the bar for the indicator's press
// overflow (indicator can reach ~78-94px vs the ~64px container).

export const HEADROOM = 16
export const TABBAR_GROUP_ID = 'tabbar'

const TABS_PAD = 36
const GLASS_PAD = 4
const CONTAINER_H = 64
const GLASS_H = 56
const CONTAINER_R = 32
const GLASS_R = 28
const TABS_COUNT = 3

const HIGHLIGHT = {
  mode: 0,
  color: [1, 1, 1],
  angle: Math.PI / 4,
  falloff: 1,
  alpha: 0.5,
  widthDp: 0.5,
}
const OUTER_SHADOW = {
  radius: 24,
  alpha: 0.1,
  offsetX: 0,
  offsetY: 0,
  color: [0, 0, 0],
}

function round2(v) {
  return Math.round(v * 100) / 100
}

/**
 * Compute canvas-local CSS-px geometry from MEASURED DOM rects.
 * layout = { bar: {left,top,width,height}, tabs: [{left,top,width,height}] }
 * Never hard-code the viewport/bar width.
 */
export function computeTabBarGeometry(layout) {
  const barW = layout.bar.width
  const barH = layout.bar.height
  const containerY = HEADROOM + Math.max(0, Math.round((barH - CONTAINER_H) / 2))
  const container = {
    x: TABS_PAD,
    y: containerY,
    w: barW - 2 * TABS_PAD,
    h: CONTAINER_H,
  }
  const glass = {
    x: TABS_PAD + GLASS_PAD,
    y: containerY + GLASS_PAD,
    w: barW - 2 * (TABS_PAD + GLASS_PAD),
    h: GLASS_H,
  }

  // Align the indicator with the FIRST REAL DOM TAB (measured), not with a
  // formula — the DOM tab is the source of truth for horizontal alignment.
  const tab0 = layout.tabs && layout.tabs[0]
  const indicatorX = tab0 ? round2(tab0.left - layout.bar.left) : glass.x
  const tabW = tab0 ? round2(tab0.width) : round2(glass.w / TABS_COUNT)

  return {
    barW,
    barH,
    container,
    glass,
    tabW,
    indicator: { x: indicatorX, y: glass.y, w: tabW, h: GLASS_H },
    containerRect: { x: container.x, y: glass.y, w: container.w, h: GLASS_H },
    containerCenterX: round2(container.x + container.w / 2),
    containerCenterY: round2(container.y + container.h / 2),
    containerWidth: container.w,
    tabsCount: TABS_COUNT,
  }
}

export function buildTabBarElements(geom) {
  const container = {
    id: 'tabbar-container',
    kind: 'glass-shape',
    rect: geom.container,
    cornerRadius: CONTAINER_R,
    refractionHeight: 24,
    refractionAmount: -24,
    depthEffect: true,
    chromaticAberration: false,
    blurRadius: 8,
    saturation: 1.5,
    brightness: 0,
    contrast: 1,
    tintColor: [0, 0, 0, 0],
    surfaceColor: [0.98, 0.98, 0.98, 0.4],
    highlight: { ...HIGHLIGHT, color: [...HIGHLIGHT.color] },
    outerShadow: { ...OUTER_SHADOW, color: [...OUTER_SHADOW.color] },
    innerShadow: null,
    label: '',
    labelColor: [0, 0, 0, 1],
    showChevron: false,
    isInteractive: false,
    scroll: false,
    independentBackdrop: true,
    useContinuousSdf: true,
    isBottomTabContainer: { groupId: TABBAR_GROUP_ID, tabsCount: TABS_COUNT },
  }

  const indicator = {
    id: 'tabbar-indicator',
    kind: 'glass-shape',
    rect: geom.indicator,
    cornerRadius: GLASS_R,
    refractionHeight: 10,
    refractionAmount: -14,
    depthEffect: false,
    chromaticAberration: true,
    blurRadius: 0,
    saturation: 1,
    brightness: 0,
    contrast: 1,
    tintColor: [0, 0, 0, 0],
    surfaceColor: [0, 0, 0, 0],
    highlight: { ...HIGHLIGHT, color: [...HIGHLIGHT.color] },
    outerShadow: { ...OUTER_SHADOW, color: [...OUTER_SHADOW.color] },
    innerShadow: { radius: 8, alpha: 0.3, offsetX: 0, offsetY: 8 },
    label: '',
    labelColor: [0, 0, 0, 1],
    showChevron: false,
    isInteractive: false,
    scroll: false,
    independentBackdrop: false,
    useContinuousSdf: true,
    isBottomTabIndicator: {
      groupId: TABBAR_GROUP_ID,
      dragWidth: geom.tabW,
      dimColor: [0, 0, 0, 0.1],
      accentColor: [0, 0.533, 1],
      containerRect: geom.containerRect,
      containerCenterX: geom.containerCenterX,
      containerCenterY: geom.containerCenterY,
      containerWidth: geom.containerWidth,
    },
  }

  // Order = z order: container first, indicator last (topmost).
  return [container, indicator]
}

/** Opaque gradient texture matching the canvas size (D-P1-4: no DOM capture). */
export function createBackgroundTexture(cssW, cssH, dpr) {
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(cssW * dpr))
  canvas.height = Math.max(1, Math.round(cssH * dpr))
  const ctx = canvas.getContext('2d', { alpha: false })
  if (!ctx) throw new Error('createBackgroundTexture: 2D context unavailable')
  const g = ctx.createLinearGradient(0, 0, 0, canvas.height)
  g.addColorStop(0, '#f4f6f3')
  g.addColorStop(1, '#ffffff')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  return canvas
}

/**
 * Owns the renderer host for the tab bar: create/resize/texture/elements/dispose.
 * `getLayout()` returns the MEASURED rects (or null); every change rebuilds the
 * texture and re-registers elements.
 */
export function useGlassTabBar(canvasRef, getLayout) {
  const ready = ref(false)
  let host = null
  let lastLayoutKey = ''

  function layoutKey(layout) {
    if (!layout || !layout.bar) return ''
    const b = layout.bar
    const tabs = (layout.tabs || [])
      .map((r) => `${r.left.toFixed(2)},${r.top.toFixed(2)},${r.width.toFixed(2)},${r.height.toFixed(2)}`)
      .join('|')
    return `${b.left.toFixed(2)},${b.top.toFixed(2)},${b.width.toFixed(2)},${b.height.toFixed(2)}#${tabs}`
  }

  function apply(layout) {
    const canvas = canvasRef.value
    if (!canvas || !layout || !layout.bar) return
    const { width, height } = layout.bar
    if (!(width > 0) || !(height > 0)) return

    // ResizeObserver + onMounted can deliver the same rects twice; skip the
    // duplicate (it would recreate the texture + FBOs for nothing).
    const key = layoutKey(layout)
    if (key && key === lastLayoutKey && host) return
    lastLayoutKey = key

    const cssH = height + HEADROOM
    if (!host) {
      host = createRendererHost(canvas, { width, height: cssH })
    } else {
      host.resize(width, cssH)
    }

    const dpr = host.renderer.dpr || 1
    const texture = createBackgroundTexture(width, cssH, dpr)
    // loadWallpaperFromSource() performs the full state update AND calls
    // requestRender() internally — do NOT call requestRender() again.
    host.renderer.loadWallpaperFromSource(texture)

    const geom = computeTabBarGeometry(layout)
    host.renderer.setElements(buildTabBarElements(geom))
    // Tab state / element set changes can leave a stale scene blur cache
    // (P0 finding). Safe to clear here; it is cheap for two static elements.
    host.renderer.clearBackdropBlurCache()

    ready.value = true

    if (import.meta.env.DEV) {
      console.log('[glass-tabbar] ready', {
        dpr,
        fbo: [host.renderer.fboW, host.renderer.fboH],
        wallpaper: host.renderer.wallpaperSize,
        elements: host.renderer.buttonConfigs.map((e) => e.id),
        container: geom.container,
        indicator: geom.indicator,
        tabW: geom.tabW,
      })
      window.__glassTabBar = { host, geom, layout }
    }
  }

  watch(getLayout, (layout) => apply(layout), { deep: true, flush: 'post' })
  onMounted(() => apply(getLayout()))

  onBeforeUnmount(() => {
    if (host) {
      const state = host.dispose()
      host = null
      if (import.meta.env.DEV) console.log('[glass-tabbar] disposed', state)
    }
    ready.value = false
    if (import.meta.env.DEV) delete window.__glassTabBar
  })

  return { ready }
}
