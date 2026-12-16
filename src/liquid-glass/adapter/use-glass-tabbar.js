import { inject, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { GLASS_STAGE_SERVICE } from '../host/glass-stage-service.js'

const OWNER = 'global:tabbar'
const TABBAR_GROUP_ID = 'tabbar'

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

// Fixed CSS pixels relative to Stage. The measured link excludes safe-area padding.
function computeTabBarGeometry(nav, tab, stage) {
  const barW = nav.width
  const left = nav.left - stage.left
  const containerY = Math.round(tab.top + tab.height / 2 - stage.top - CONTAINER_H / 2)
  const container = {
    x: left + TABS_PAD,
    y: containerY,
    w: barW - 2 * TABS_PAD,
    h: CONTAINER_H,
  }
  const glass = {
    x: left + TABS_PAD + GLASS_PAD,
    y: containerY + GLASS_PAD,
    w: barW - 2 * (TABS_PAD + GLASS_PAD),
    h: GLASS_H,
  }

  // Align the indicator with the FIRST REAL DOM TAB (measured), not with a
  // formula — the DOM tab is the source of truth for horizontal alignment.
  const indicatorX = round2(tab.left - stage.left)
  const tabW = round2(tab.width)

  return {
    container,
    tabW,
    indicator: { x: indicatorX, y: glass.y, w: tabW, h: GLASS_H },
    containerRect: { x: container.x, y: glass.y, w: container.w, h: GLASS_H },
    containerCenterX: round2(container.x + container.w / 2),
    containerCenterY: round2(container.y + container.h / 2),
    containerWidth: container.w,
    tabsCount: TABS_COUNT,
  }
}

function buildTabBarElements(geom) {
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
    highlight: { ...HIGHLIGHT, alpha: 0.78, widthDp: 0.85, color: [...HIGHLIGHT.color] },
    outerShadow: { radius: 13, alpha: 0.22, offsetX: 0, offsetY: 3, color: [0.12, 0.18, 0.16] },
    innerShadow: null,
    label: '',
    labelColor: [0, 0, 0, 1],
    showChevron: false,
    isInteractive: false,
    scroll: false,
    independentBackdrop: false,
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

// The container and indicator are one atomic Registry entry.
export function useGlassStageTabBar(navEl, selectedIndex) {
  const service = inject(GLASS_STAGE_SERVICE, null)
  const active = ref(false)
  const pending = ref(!!service?.available)
  // DOM pages paint above the single Stage. Reserve just the fixed nav strip
  // so scrolling panels cannot cover the capsule or collide with its labels.
  let shell
  let navTop = 0
  function clipPage() {
    if (!active.value) return
    const edge = navTop + window.scrollY
    shell.style.setProperty('--tabbar-clip', `inset(-100vmax -100vmax calc(100% - ${edge}px))`)
  }
  let registered = false
  let failed = false
  let observer
  let lastGeometry = ''
  let synced = null

  function release() {
    active.value = false
    pending.value = false
    shell?.style.removeProperty('--tabbar-clip')
    shell?.style.removeProperty('--dock-reserve')
    synced = null
    lastGeometry = ''
    if (!registered) return
    registered = false
    service.unregister(OWNER)
  }

  function fail(error) {
    failed = true
    release()
    console.error('[glass-tabbar] DOM fallback', error)
  }

  function sync() {
    if (!registered || failed || !service.available) return
    try {
      if (synced !== selectedIndex.value) {
        if (!service.selectTab(selectedIndex.value)) throw new Error('Tab selection unavailable')
        synced = selectedIndex.value
      }
    } catch (error) {
      fail(error)
    }
  }

  function measure() {
    if (failed || !service?.available || !navEl.value) return
    const nav = navEl.value
    const tab = nav.querySelector('.tab')
    const stage = service.getViewport()?.stageRect
    if (!tab || !stage) return
    const bar = nav.getBoundingClientRect()
    const link = tab.getBoundingClientRect()
    if (bar.width <= 2 * (TABS_PAD + GLASS_PAD) || !link.width) return release()
    navTop = bar.top
    clipPage()
    const geometry = computeTabBarGeometry(bar, link, stage)
    const key = JSON.stringify(geometry)
    if (key === lastGeometry) return
    try {
      const elements = buildTabBarElements(geometry)
      const ok = registered
        ? service.update(OWNER, elements)
        : service.register(OWNER, { layer: 'fixed', elements })
      if (!ok) throw new Error('Tab registration unavailable')
      registered = true
      lastGeometry = key
      // Registry flush runs first. Seed the toggle before the first render rAF.
      queueMicrotask(() => {
        if (!registered || !service.available || key !== lastGeometry) return
        const registry = service.getRegistrySnapshot()
        if (!registry?.appliedOwnerIds.includes(OWNER) || registry.lastFlush?.status === 'failed') {
          fail(new Error('Tab commit failed'))
          return
        }
        sync()
        if (registered) {
          shell.style.setProperty('--dock-reserve', 'var(--dock-lift)')
          active.value = true
          pending.value = false
          clipPage()
        }
      })
    } catch (error) {
      fail(error)
    }
  }

  watch(selectedIndex, sync, { flush: 'post' })
  watch(() => service?.available, ok => ok ? measure() : release(), { flush: 'post' })
  onMounted(() => {
    shell = navEl.value.parentElement
    window.addEventListener('scroll', clipPage, { passive: true })
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(measure)
      observer.observe(navEl.value, { box: 'border-box' })
      observer.observe(navEl.value.querySelector('.tab'))
      observer.observe(navEl.value.querySelector('.safe-inset'))
    }
    window.addEventListener('resize', measure)
    window.visualViewport?.addEventListener('resize', measure)
    window.visualViewport?.addEventListener('scroll', measure)
    measure()
  })
  onBeforeUnmount(() => {
    window.removeEventListener('scroll', clipPage)
    observer?.disconnect()
    window.removeEventListener('resize', measure)
    window.visualViewport?.removeEventListener('resize', measure)
    window.visualViewport?.removeEventListener('scroll', measure)
    release()
  })
  return { active, pending }
}
