import { LiquidGlassRenderer } from '../vendor/renderer/index.ts'
import { makeTabDragInteractions } from '../vendor/tab-drag.ts'
import { GlassElementRegistry } from './GlassElementRegistry.js'

// S1-A/S1-B/S1-C: the ONLY manager of the application-level global renderer.
// One Host owns exactly one canvas + WebGL context + LiquidGlassRenderer and
// the single GlassElementRegistry. It also owns Stage sizing/DPR/resize and
// native window scroll -> renderer sync. The renderer instance is kept in a
// private field and is NEVER exposed to business components (see docs 11-13).

// Coordinate contract (verified against vendor sources):
//   Stage CSS px: canvas-relative, top-left origin; renderer.resize(cssW, cssH)
//   WebGL drawing buffer px: round(css * dpr); FBOs are sized in device px
//   dpr: capped devicePixelRatio (default max 2); set BEFORE first resize()
//   scrollY/contentHeight: CSS px. scroll:true element screen y = rect.y - scrollY.
//   Stage is fixed at top:0, so window.scrollY is directly usable as scrollY.

const PROGRAM_FIELDS = [
  'elementProgram',
  'shadowProgram',
  'wallpaperProgram',
  'foregroundProgram',
  'highlightProgram',
  'tintProgram',
  'rimHighlightProgram',
  'highlightStrokeProgram',
  'highlightCompositeProgram',
  'strokeMaskCompositeProgram',
  'innerShadowMaskCompositeProgram',
  'plainRectProgram',
  'progressiveBlurProgram',
  'copyProgram',
  'solidFillProgram',
  'colorControlsProgram',
  'sceneTintProgram',
  'elFboCompositeProgram',
  'elFboCropProgram',
]

function nowMs() {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now()
}

function computeDpr(maxDpr) {
  const device = typeof window !== 'undefined' ? Number(window.devicePixelRatio) || 1 : 1
  const cap = Number.isFinite(maxDpr) && maxDpr > 0 ? maxDpr : 2
  return Math.max(1, Math.min(device, cap))
}

function errorMessage(err) {
  return err && err.message ? String(err.message) : String(err)
}

function readGlInfo(gl) {
  const dbg = gl.getExtension('WEBGL_debug_renderer_info')
  const rendererName = dbg
    ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)
    : gl.getParameter(gl.RENDERER)
  return {
    webglVersion: String(gl.getParameter(gl.VERSION) || ''),
    glslVersion: String(gl.getParameter(gl.SHADING_LANGUAGE_VERSION) || ''),
    glRenderer: String(rendererName || ''),
    maxTextureImageUnits: gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS),
    maxTextureSize: gl.getParameter(gl.MAX_TEXTURE_SIZE),
  }
}

function readProgramInfo(gl, renderer) {
  let created = 0
  let linked = 0
  for (const field of PROGRAM_FIELDS) {
    const prog = renderer[field]
    if (!prog) continue
    created += 1
    if (gl.getProgramParameter(prog, gl.LINK_STATUS)) linked += 1
  }
  return { total: PROGRAM_FIELDS.length, created, linked }
}

export class GlassRendererHost {
  #options
  #s
  #registry
  #tabDrag = null

  constructor(options = {}) {
    this.#options = {
      surface: options.surface || null,
      maxDpr: options.maxDpr ?? 2,
      blurDownsample: options.blurDownsample ?? 4,
      // S2-A: transparent stage canvas (alpha:true + premultiplied alpha).
      // The scene FBO is cleared to (0,0,0,0) so the canvas only shows where
      // elements were drawn — the DOM page stays visible underneath.
      transparentCanvas: options.transparentCanvas === true,
      // Trailing debounce so address-bar animation / repeated visualViewport
      // notifications cannot rebuild all FBOs on every animation frame.
      resizeDebounceMs: Number.isFinite(options.resizeDebounceMs) && options.resizeDebounceMs >= 0
        ? options.resizeDebounceMs
        : 100,
      onStateChange: typeof options.onStateChange === 'function' ? options.onStateChange : null,
    }
    this.#s = {
      surface: this.#options.surface,
      canvas: null,
      renderer: null,
      glRef: null,
      initialized: false,
      failed: false,
      disposed: false,
      contextLost: false,
      status: 'idle',
      failurePhase: null,
      failureMessage: null,
      dpr: 1,
      rawDpr: 1,
      blurDownsample: this.#options.blurDownsample,
      cssW: 0,
      cssH: 0,
      scrollY: null,
      contentHeight: null,
      lastScrollSource: null,
      pendingSizeSource: null,
      pendingScrollSource: null,
      resizeTimer: null,
      scrollRafId: null,
      canvasPixelW: 0,
      canvasPixelH: 0,
      fboW: 0,
      fboH: 0,
      glInfo: null,
      programs: null,
      resizeObserver: null,
      dprTimer: null,
      contentResizeObserver: null,
      contentMutationObserver: null,
      contextLostHandler: null,
      windowResizeHandler: null,
      orientationChangeHandler: null,
      windowScrollHandler: null,
      visualViewportHandler: null,
      dprMediaQuery: null,
      dprChangeHandler: null,
      dprWatchRaw: null,
      initStartedAt: 0,
      readyAt: null,
      lastDispose: null,
      // Last element table successfully passed to renderer.setElements().
      // Kept for rollback if a later registry commit throws.
      registryAppliedElements: [],
      counters: {
        initAttempts: 0,
        canvasCreated: 0,
        canvasRemoved: 0,
        rendererCreateAttempts: 0,
        rendererCreated: 0,
        rendererCreateFailures: 0,
        rendererDisposeCalls: 0,
        rendererDisposed: 0,
        rendererDisposeErrors: 0,
        rendererResizeCalls: 0,
        resizeRequests: 0,
        resizeSkippedUnchanged: 0,
        resizeDebouncedCalls: 0,
        visualViewportEvents: 0,
        dprChangeEvents: 0,
        setScrollYCalls: 0,
        setContentHeightCalls: 0,
        scrollSyncRequests: 0,
        scrollSyncFrames: 0,
        contentMutationEvents: 0,
        contextLostEvents: 0,
        contextDropRequests: 0,
        failures: 0,
        disposeCalls: 0,
        repeatedDisposeNoops: 0,
        registryCommitAttempts: 0,
        registrySetElementsCalls: 0,
        registryCommitted: 0,
        registryCommitBlocked: 0,
        registryCommitFailures: 0,
        registryRollbackCalls: 0,
        registryRollbackSuccesses: 0,
        registryRollbackFailures: 0,
        registryToggleGroupRemovals: 0,
        registryToggleGroupsRemoved: 0,
        registryGroupCleanupErrors: 0,
        registrySceneChanges: 0,
        registryCacheInvalidations: 0,
        registryCacheInvalidationErrors: 0,
      },
    }
    this.#registry = new GlassElementRegistry({
      commit: (plan) => this.#commitRegistryPlan(plan),
    })
  }

  /**
   * Create canvas -> WebGL context + Renderer -> configure -> initial resize.
   * Any failure tears down all created resources, enters `failed` and notifies
   * the Stage; never throws to the caller.
   */
  init() {
    const s = this.#s
    if (s.disposed || s.failed || s.initialized) return s.initialized
    s.counters.initAttempts += 1
    s.initStartedAt = nowMs()
    s.status = 'initializing'
    this.#notify()

    let phase = 'surface'
    try {
      const surface = s.surface
      if (!surface || typeof surface.appendChild !== 'function') {
        throw new Error('GlassRendererHost: stage surface container is required')
      }
      if (typeof document === 'undefined') {
        throw new Error('GlassRendererHost: document unavailable')
      }

      phase = 'canvas'
      const canvas = document.createElement('canvas')
      s.counters.canvasCreated += 1
      canvas.id = 'glass-stage'
      canvas.className = 'glass-stage-canvas'
      canvas.setAttribute('aria-hidden', 'true')
      // Sizing/positioning is owned by GlassStage/.stage-surface; the canvas
      // fills the surface and never receives pointer events.
      canvas.style.cssText = 'display:block;width:100%;height:100%;pointer-events:none;'
      surface.appendChild(canvas)
      s.canvas = canvas

      // The renderer constructor creates the WebGL context internally
      // (vendor/renderer/index.ts:969-977) and throws 'WebGL not supported'
      // when getContext returns null. It may also throw mid-constructor while
      // compiling/linking the 19 programs; in that case `new` never returns a
      // usable instance, so teardown only has the canvas/context to release.
      phase = 'renderer'
      s.counters.rendererCreateAttempts += 1
      let renderer = null
      try {
        renderer = new LiquidGlassRenderer(canvas, {
          alpha: this.#options.transparentCanvas,
        })
      } catch (err) {
        s.counters.rendererCreateFailures += 1
        throw err
      }
      s.renderer = renderer
      s.glRef = renderer.gl || null
      s.counters.rendererCreated += 1

      const gl = renderer.gl
      if (!gl) throw new Error('GlassRendererHost: WebGL context unavailable')
      if (typeof gl.isContextLost === 'function' && gl.isContextLost()) {
        throw new Error('GlassRendererHost: WebGL context lost during init')
      }

      // Context loss: identify it, preventDefault (per architecture doc),
      // stop using the dead renderer, enter explicit failed state. No
      // automatic restore in S1-A.
      s.contextLostHandler = (event) => this.#handleContextLost(event)
      canvas.addEventListener('webglcontextlost', s.contextLostHandler, false)

      phase = 'configure'
      // dpr / blurDownsample MUST be set before the first resize()
      // (methods-wallpaper.ts:329-340, methods-fbo.ts:96-246).
      s.rawDpr = typeof window !== 'undefined' ? Number(window.devicePixelRatio) || 1 : 1
      s.dpr = computeDpr(this.#options.maxDpr)
      renderer.dpr = s.dpr
      renderer.blurDownsample = s.blurDownsample
      s.glInfo = readGlInfo(gl)
      s.programs = readProgramInfo(gl, renderer)

      phase = 'resize'
      const size = this.#measure()
      if (!(size.width > 0) || !(size.height > 0)) {
        throw new Error(`GlassRendererHost: invalid stage size ${size.width}x${size.height}`)
      }
      s.counters.rendererResizeCalls += 1
      renderer.resize(size.width, size.height)
      this.#captureRendererGeometry()

      phase = 'listeners'
      this.#attachEnvironmentListeners()

      s.initialized = true
      phase = 'scroll-sync'
      // Initial scroll position / content height are applied synchronously so
      // a reload at a non-zero scrollY is correct on the very first frame.
      this.#applyScroll('init')
      s.readyAt = nowMs()
      s.status = 'ready'
      this.#notify()
      return true
    } catch (err) {
      this.#fail(phase, err)
      return false
    }
  }

  /**
   * Unified resize entry. With no arguments re-measures the stage surface;
   * optional explicit CSS dimensions are accepted for future Stage callers.
   */
  resize(width, height) {
    const s = this.#s
    if (s.disposed || s.failed || !s.initialized || !s.renderer) return this.snapshot()
    if (Number.isFinite(width) && Number.isFinite(height)) {
      this.#applyResize(width, height, 'api')
    } else {
      this.#syncSize('api')
    }
    return this.snapshot()
  }

  /**
   * S1-B registry facade. Components only use these (never setElements()).
   * Validation/conflict errors throw synchronously and leave state untouched;
   * effective commits are batched per microtask and executed by the Host.
   */
  register(ownerId, config) {
    return this.#registry.register(ownerId, config)
  }

  update(ownerId, elements) {
    return this.#registry.update(ownerId, elements)
  }

  unregister(ownerId) {
    return this.#registry.unregister(ownerId)
  }

  selectTab(index) {
    const s = this.#s
    if (!s.initialized || s.failed || s.disposed || !Number.isInteger(index)) return false
    const tabs = s.registryAppliedElements.find(el => el.isBottomTabContainer?.groupId === 'tabbar')
    if (!tabs || index < 0 || index >= tabs.isBottomTabContainer.tabsCount) return false
    s.renderer.setTabSelected('tabbar', index, tabs.isBottomTabContainer.tabsCount)
    return true
  }

  dragTab(phase, x) {
    const s = this.#s
    if (!s.initialized || s.failed || s.disposed) return null
    if (phase === 'start') {
      const elements = s.registryAppliedElements
      const indicator = elements.find(el => el.isBottomTabIndicator?.groupId === 'tabbar')
      const tabs = elements.find(el => el.isBottomTabContainer?.groupId === 'tabbar')
      if (!indicator || !tabs || !Number.isFinite(x)) return null
      const { groupId, dragWidth } = indicator.isBottomTabIndicator
      const drag = { selected: null }
      drag.actions = makeTabDragInteractions(
        groupId, dragWidth, tabs.isBottomTabContainer.tabsCount,
        index => { drag.selected = index }, { current: s.renderer },
      )
      this.#tabDrag = drag
      drag.actions.onDragStart({ x })
      return true
    }
    const drag = this.#tabDrag
    if (!drag) return null
    if (phase === 'move' && Number.isFinite(x)) {
      drag.actions.onDrag({ x })
      return true
    }
    if (phase === 'end') {
      this.#tabDrag = null
      drag.actions.onDragEnd()
      return drag.selected
    }
    return null
  }

  getRegistrySnapshot() {
    return this.#registry.getSnapshot()
  }

  /**
   * S2-A: read-only viewport geometry for scene adapters (plain data only —
   * no renderer / gl / canvas objects are exposed).
   * `stageRect` is the Stage surface rect in viewport CSS px; adapters convert
   * DOM rects into Scene coordinates with it (see migration-docs/10 §7.1).
   */
  getViewport() {
    const s = this.#s
    let stageRect = null
    if (s.surface && typeof s.surface.getBoundingClientRect === 'function') {
      const rect = s.surface.getBoundingClientRect()
      stageRect = {
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
      }
    }
    return {
      stageRect,
      dpr: s.dpr,
      cssWidth: s.cssW,
      cssHeight: s.cssH,
      scrollY: s.scrollY,
      contentHeight: s.contentHeight,
      transparentCanvas: this.#options.transparentCanvas,
    }
  }

  flushRegistry() {
    return this.#registry.flush()
  }

  /** Idempotent teardown. Never touches any other canvas/component. */
  dispose() {
    const s = this.#s
    s.counters.disposeCalls += 1
    if (s.disposed) {
      s.counters.repeatedDisposeNoops += 1
      return this.snapshot()
    }
    s.disposed = true
    s.initialized = false
    s.status = 'disposed'
    this.#teardown()
    return this.snapshot()
  }

  /** Minimal plain-object debug snapshot. Contains NO renderer/gl objects. */
  snapshot() {
    const s = this.#s
    let live = null
    const r = s.renderer
    if (r) {
      try {
        const gl = r.gl
        live = {
          glContextLost: !!(gl && typeof gl.isContextLost === 'function' && gl.isContextLost()),
          dpr: r.dpr,
          blurDownsample: r.blurDownsample,
          cssSize: [r.cssWidth, r.cssHeight],
          canvasPixelSize: [r.canvas.width, r.canvas.height],
          fboSize: [r.fboW, r.fboH],
          needsRedraw: !!r.needsRedraw,
          rafId: r.rafId,
          animRafId: r.animRafId,
          wallpaperReady: !!r.wallpaperReady,
          backgroundColor: r.backgroundColor ? [...r.backgroundColor] : null,
          elementCount: Array.isArray(r.buttonConfigs) ? r.buttonConfigs.length : 0,
          elementIds: Array.isArray(r.buttonConfigs) ? r.buttonConfigs.map((el) => el.id) : [],
          buttonStateIds: r.buttonStates ? [...r.buttonStates.keys()] : [],
          toggleGroupCount: r.toggleStates ? r.toggleStates.size : 0,
          toggleGroupIds: r.toggleStates ? [...r.toggleStates.keys()] : [],
          toggleGroupSummary: r.toggleStates
            ? Object.fromEntries(
                [...r.toggleStates.entries()].map(([id, tg]) => [
                  id,
                  {
                    fraction: tg.fraction,
                    targetFraction: tg.targetFraction,
                    pressProgress: tg.pressProgress,
                    scaleX: tg.scaleX,
                    scaleY: tg.scaleY,
                    panelOffset: tg.panelOffset,
                    isDragging: tg.isDragging,
                  },
                ]),
              )
            : {},
          useBlurCache: !!r.useBlurCache,
          sceneContentVersion: r.sceneContentVersion ?? 0,
          scrollY: r.scrollY,
          contentHeight: r.contentHeight,
          lastRenderedScrollY: r.lastRenderedScrollY,
          lastBlurCacheScrollY: r._lastBlurCacheScrollY,
          fgTextureIds: r.fgTextures ? [...r.fgTextures.keys()] : [],
          fgDirtyIds: r.fgDirtyIds ? [...r.fgDirtyIds] : [],
          elFboCacheIds: r.elFboCache ? [...r.elFboCache.keys()] : [],
          blurCacheSize: r.backdropBlurCache ? r.backdropBlurCache.size : 0,
          blurCacheKeys: r.backdropBlurCache ? [...r.backdropBlurCache.keys()] : [],
        }
      } catch (err) {
        live = { error: errorMessage(err) }
      }
    }
    return {
      status: s.status,
      initialized: s.initialized,
      failed: s.failed,
      disposed: s.disposed,
      contextLost: s.contextLost,
      failurePhase: s.failurePhase,
      failureMessage: s.failureMessage,
      canvasAttached: !!(s.canvas && s.canvas.isConnected),
      dpr: s.dpr,
      blurDownsample: s.blurDownsample,
      cssSize: [s.cssW, s.cssH],
      canvasPixelSize: [s.canvasPixelW, s.canvasPixelH],
      fboSize: [s.fboW, s.fboH],
      glInfo: s.glInfo ? { ...s.glInfo } : null,
      programs: s.programs ? { ...s.programs } : null,
      viewport: {
        // CSS px: stage surface rect (not the page viewport)
        stageCssSize: [s.cssW, s.cssH],
        // WebGL drawing buffer px = round(stageCssSize * capped dpr)
        drawingBufferSize: [s.canvasPixelW, s.canvasPixelH],
        dpr: s.dpr,
        rawDevicePixelRatio: s.rawDpr,
        pageViewport: typeof window !== 'undefined'
          ? [window.innerWidth, window.innerHeight]
          : [0, 0],
        visualViewport: typeof window !== 'undefined' && window.visualViewport
          ? {
              width: window.visualViewport.width,
              height: window.visualViewport.height,
              offsetTop: window.visualViewport.offsetTop,
              scale: window.visualViewport.scale,
            }
          : null,
        scrollY: s.scrollY,
        contentHeight: s.contentHeight,
        lastScrollSource: s.lastScrollSource,
        pendingResizeSource: s.pendingSizeSource,
        resizeTimerPending: s.resizeTimer !== null,
        scrollRafPending: s.scrollRafId !== null,
      },
      live,
      registry: this.#registry.getSnapshot(),
      stats: {
        ...s.counters,
        initDurationMs: s.readyAt !== null ? Math.round((s.readyAt - s.initStartedAt) * 100) / 100 : null,
        lastDispose: s.lastDispose ? { ...s.lastDispose } : null,
      },
    }
  }

  /**
   * Host-only commit point: the ONLY place that calls renderer.setElements().
   * Runs after the registry has validated a complete merged table.
   */
  #commitRegistryPlan(plan) {
    const s = this.#s
    const gl = s.glRef || (s.renderer && s.renderer.gl)
    const glLost = !!(gl && typeof gl.isContextLost === 'function' && gl.isContextLost())
    if (glLost && !s.disposed && !s.failed && !s.contextLost && s.renderer) {
      // Context lost synchronously (webglcontextlost event is dispatched
      // asynchronously): enter the explicit invalid state immediately so a
      // queued registry microtask can never submit to a dead renderer.
      s.contextLost = true
      s.counters.contextLostEvents += 1
      this.#fail('context-lost', new Error('WebGL context lost'))
    }
    if (s.disposed || s.failed || s.contextLost || !s.initialized || !s.renderer) {
      s.counters.registryCommitBlocked += 1
      return { ok: false, blocked: true, reason: s.status }
    }
    const r = s.renderer
    const previousElements = s.registryAppliedElements
    s.counters.registryCommitAttempts += 1
    s.counters.registrySetElementsCalls += 1
    try {
      r.setElements(plan.elements)

      // D4: drop toggle group state only for groups no owner holds anymore.
      for (const groupId of plan.removedGroupIds || []) {
        s.counters.registryToggleGroupRemovals += 1
        try {
          if (typeof r.removeToggleGroup !== 'function') {
            throw new Error('renderer.removeToggleGroup() is unavailable')
          }
          if (r.removeToggleGroup(groupId)) {
            s.counters.registryToggleGroupsRemoved += 1
          }
        } catch (err) {
          s.counters.registryGroupCleanupErrors += 1
          console.error(`[glass-stage] toggle group cleanup failed (${groupId}):`, err)
        }
      }

      // Cache ownership boundary: registry only flagged sceneChanged; Host
      // decides and performs the invalidation (only on real scene-layer change).
      if (plan.sceneChanged) {
        s.counters.registrySceneChanges += 1
        try {
          r.clearBackdropBlurCache()
          s.counters.registryCacheInvalidations += 1
        } catch (err) {
          s.counters.registryCacheInvalidationErrors += 1
          console.error('[glass-stage] scene cache invalidation failed:', err)
          throw err
        }
      }

      // Budget one cold blur per current glass (two Home cards + capsule at most).
      // Keep the vendor default on routes without the fixed tabs.
      r.blurCacheMissesPerFrame = plan.elements.some(el => el.isBottomTabContainer)
        ? Math.max(1, plan.elements.filter(el => el.kind === 'glass-shape' && el.blurRadius > 0).length)
        : 1
      s.registryAppliedElements = plan.elements.slice()
      s.counters.registryCommitted += 1
      return { ok: true, applied: true }
    } catch (err) {
      s.counters.registryCommitFailures += 1
      console.error('[glass-stage] registry commit failed:', err)
      // Keep the previous valid element table in the renderer.
      try {
        s.counters.registryRollbackCalls += 1
        r.setElements(previousElements.slice())
        s.counters.registryRollbackSuccesses += 1
      } catch (rollbackErr) {
        s.counters.registryRollbackFailures += 1
        console.error('[glass-stage] registry rollback failed:', rollbackErr)
        this.#fail('registry-rollback', rollbackErr)
      }
      return { ok: false, error: err }
    }
  }

  #notify() {
    const cb = this.#options.onStateChange
    if (!cb) return
    try {
      cb(this.snapshot())
    } catch (err) {
      console.error('[glass-stage] state listener failed:', err)
    }
  }

  #measure() {
    const surface = this.#s.surface
    if (!surface) return { width: 0, height: 0 }
    let width = 0
    let height = 0
    if (typeof surface.getBoundingClientRect === 'function') {
      const rect = surface.getBoundingClientRect()
      width = Number(rect.width) || 0
      height = Number(rect.height) || 0
    }
    if (!(width > 0)) width = Number(surface.clientWidth) || 0
    if (!(height > 0)) height = Number(surface.clientHeight) || 0
    return { width, height }
  }

  #captureRendererGeometry() {
    const s = this.#s
    const r = s.renderer
    const c = s.canvas
    if (!r || !c) return
    s.cssW = r.cssWidth
    s.cssH = r.cssHeight
    s.canvasPixelW = c.width
    s.canvasPixelH = c.height
    s.fboW = r.fboW
    s.fboH = r.fboH
    s.dpr = r.dpr
  }

  #attachEnvironmentListeners() {
    const s = this.#s
    if (typeof ResizeObserver !== 'undefined' && s.surface) {
      // The Stage surface is the ONLY geometry source for renderer.resize().
      s.resizeObserver = new ResizeObserver(() => this.#scheduleSizeSync('surface-resize'))
      s.resizeObserver.observe(s.surface)
    }
    if (typeof window === 'undefined') return

    s.windowResizeHandler = () => this.#scheduleSizeSync('window-resize')
    window.addEventListener('resize', s.windowResizeHandler, false)
    s.orientationChangeHandler = () => this.#scheduleSizeSync('orientationchange')
    window.addEventListener('orientationchange', s.orientationChangeHandler, false)

    s.windowScrollHandler = () => this.#syncScroll('scroll')
    window.addEventListener('scroll', s.windowScrollHandler, { passive: true, capture: false })

    // visualViewport is diagnostic/measurement only: a keyboard or address
    // bar change there does NOT by itself prove Stage CSS size changed.
    const vv = window.visualViewport
    if (vv) {
      s.visualViewportHandler = () => {
        s.counters.visualViewportEvents += 1
        this.#scheduleSizeSync('visual-viewport')
        this.#syncScroll('visual-viewport')
      }
      if (typeof vv.addEventListener === 'function') {
        vv.addEventListener('resize', s.visualViewportHandler, { passive: true })
      } else if (typeof vv.addListener === 'function') {
        vv.addListener(s.visualViewportHandler)
      }
    }

    const docEl = document.documentElement
    if (typeof ResizeObserver !== 'undefined' && docEl) {
      s.contentResizeObserver = new ResizeObserver(() => this.#syncScroll('content-resize'))
      s.contentResizeObserver.observe(docEl)
      if (document.body && document.body !== docEl) {
        s.contentResizeObserver.observe(document.body)
      }
    }
    if (typeof MutationObserver !== 'undefined' && document.body) {
      s.contentMutationObserver = new MutationObserver(() => {
        s.counters.contentMutationEvents += 1
        this.#syncScroll('dom-mutation')
      })
      s.contentMutationObserver.observe(document.body, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: ['style', 'class', 'hidden'],
      })
    }
    this.#refreshDprWatch()
    // Some browser emulators change devicePixelRatio without firing resize
    // or resolution events. Never allocate, measure or draw on an unchanged tick.
    s.dprTimer = setInterval(() => {
      if (!document.hidden && s.resizeTimer === null && window.devicePixelRatio !== s.rawDpr) {
        this.#scheduleSizeSync('dpr-check')
      }
    }, 500)
  }

  #scheduleSizeSync(source) {
    const s = this.#s
    if (s.disposed || s.failed || !s.initialized || !s.renderer) return
    s.counters.resizeRequests += 1
    s.pendingSizeSource = source
    if (s.resizeTimer !== null) clearTimeout(s.resizeTimer)
    s.resizeTimer = setTimeout(() => {
      s.resizeTimer = null
      const pending = s.pendingSizeSource || source
      s.pendingSizeSource = null
      s.counters.resizeDebouncedCalls += 1
      this.#syncSize(pending)
    }, this.#options.resizeDebounceMs)
  }

  #syncSize(source) {
    const s = this.#s
    if (s.disposed || s.failed || !s.initialized || !s.renderer) return
    if (typeof window !== 'undefined') {
      s.rawDpr = Number(window.devicePixelRatio) || 1
    }
    const size = this.#measure()
    if (!(size.width > 0) || !(size.height > 0)) return
    this.#applyResize(size.width, size.height, source)
  }

  #applyResize(width, height, source) {
    const s = this.#s
    const r = s.renderer
    if (!r || s.disposed || s.failed || !s.initialized) return
    if (!(width > 0) || !(height > 0)) return
    const rawDpr = typeof window !== 'undefined' ? Number(window.devicePixelRatio) || 1 : 1
    s.rawDpr = rawDpr
    const nextDpr = computeDpr(this.#options.maxDpr)
    const sizeChanged = width !== s.cssW || height !== s.cssH
    const dprChanged = nextDpr !== s.dpr
    if (!sizeChanged && !dprChanged) {
      s.counters.resizeSkippedUnchanged += 1
      this.#refreshDprWatch()
      return
    }
    try {
      if (dprChanged) {
        s.dpr = nextDpr
        r.dpr = nextDpr
      }
      s.counters.rendererResizeCalls += 1
      r.resize(width, height)
      this.#captureRendererGeometry()
      this.#refreshDprWatch()
      // cssHeight affects scrollY clamping; re-apply after a real resize.
      this.#syncScroll('resize')
    } catch (err) {
      this.#fail('resize', err)
    }
  }

  #refreshDprWatch() {
    const s = this.#s
    if (typeof window === 'undefined') return
    const raw = Number(window.devicePixelRatio) || 1
    if (s.dprMediaQuery && s.dprWatchRaw === raw) return
    if (s.dprMediaQuery) {
      if (s.dprChangeHandler && typeof s.dprMediaQuery.removeEventListener === 'function') {
        s.dprMediaQuery.removeEventListener('change', s.dprChangeHandler)
      } else if (s.dprChangeHandler && typeof s.dprMediaQuery.removeListener === 'function') {
        s.dprMediaQuery.removeListener(s.dprChangeHandler)
      }
      s.dprMediaQuery = null
      s.dprChangeHandler = null
    }
    if (typeof window.matchMedia !== 'function') return
    s.dprWatchRaw = raw
    s.dprMediaQuery = window.matchMedia(`(resolution: ${raw}dppx)`)
    s.dprChangeHandler = () => {
      s.counters.dprChangeEvents += 1
      this.#scheduleSizeSync('dpr-change')
      this.#refreshDprWatch()
    }
    if (typeof s.dprMediaQuery.addEventListener === 'function') {
      s.dprMediaQuery.addEventListener('change', s.dprChangeHandler)
    } else if (typeof s.dprMediaQuery.addListener === 'function') {
      s.dprMediaQuery.addListener(s.dprChangeHandler)
    }
  }

  /** Coalesce native scroll / DOM height changes into one rAF apply. */
  #syncScroll(source) {
    const s = this.#s
    if (s.disposed || s.failed || !s.initialized || !s.renderer) return
    s.counters.scrollSyncRequests += 1
    s.pendingScrollSource = source
    if (s.scrollRafId !== null) return
    if (typeof requestAnimationFrame !== 'function') {
      this.#applyScroll(source)
      return
    }
    s.scrollRafId = requestAnimationFrame(() => {
      s.scrollRafId = null
      s.counters.scrollSyncFrames += 1
      this.#applyScroll(s.pendingScrollSource || source)
    })
  }

  #applyScroll(source) {
    const s = this.#s
    const r = s.renderer
    if (!r || s.disposed || s.failed || !s.initialized || !r.setScrollY || !r.setContentHeight) return
    const docEl = typeof document !== 'undefined' ? document.documentElement : null
    const body = typeof document !== 'undefined' ? document.body : null
    const contentHeight = Math.max(
      Number(docEl && docEl.scrollHeight) || 0,
      Number(body && body.scrollHeight) || 0,
      Number(typeof window !== 'undefined' ? window.innerHeight : 0) || 0,
    )
    const rawScrollY = typeof window !== 'undefined'
      ? Number(window.scrollY !== undefined ? window.scrollY : window.pageYOffset) || 0
      : 0
    const scrollY = Math.max(0, rawScrollY)
    let changed = false
    if (s.contentHeight === null || contentHeight !== s.contentHeight) {
      s.contentHeight = contentHeight
      r.setContentHeight(contentHeight)
      s.counters.setContentHeightCalls += 1
      changed = true
    }
    if (s.scrollY === null || scrollY !== s.scrollY) {
      s.scrollY = scrollY
      r.setScrollY(scrollY)
      s.counters.setScrollYCalls += 1
      changed = true
    }
    if (changed) s.lastScrollSource = source
  }

  #handleContextLost(event) {
    const s = this.#s
    if (event && typeof event.preventDefault === 'function') event.preventDefault()
    if (s.disposed || s.failed) return
    s.contextLost = true
    s.counters.contextLostEvents += 1
    this.#fail('context-lost', new Error('WebGL context lost'))
  }

  #fail(phase, err) {
    const s = this.#s
    if (s.failed) return
    s.failed = true
    s.initialized = false
    s.failurePhase = phase
    s.failureMessage = errorMessage(err)
    s.status = phase === 'context-lost' ? 'context-lost' : 'failed'
    s.counters.failures += 1
    console.error(`[glass-stage] ${phase} failed:`, err)
    this.#teardown()
    this.#notify()
  }

  #teardown() {
    this.#tabDrag = null
    const s = this.#s

    // 1. Cancel pending work and remove every listener/observer this Host owns.
    if (s.resizeTimer !== null) {
      clearTimeout(s.resizeTimer)
      s.resizeTimer = null
    }
    if (s.scrollRafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(s.scrollRafId)
      s.scrollRafId = null
    }
    if (s.dprTimer !== null) {
      clearInterval(s.dprTimer)
      s.dprTimer = null
    }
    for (const key of ['resizeObserver', 'contentResizeObserver', 'contentMutationObserver']) {
      if (s[key]) {
        try {
          s[key].disconnect()
        } catch (e) {
          // Ignore: teardown must continue.
        }
        s[key] = null
      }
    }
    if (typeof window !== 'undefined') {
      if (s.windowResizeHandler) {
        window.removeEventListener('resize', s.windowResizeHandler, false)
        s.windowResizeHandler = null
      }
      if (s.orientationChangeHandler) {
        window.removeEventListener('orientationchange', s.orientationChangeHandler, false)
        s.orientationChangeHandler = null
      }
      if (s.windowScrollHandler) {
        window.removeEventListener('scroll', s.windowScrollHandler, false)
        s.windowScrollHandler = null
      }
      const vv = window.visualViewport
      if (vv && s.visualViewportHandler) {
        if (typeof vv.removeEventListener === 'function') {
          vv.removeEventListener('resize', s.visualViewportHandler)
        } else if (typeof vv.removeListener === 'function') {
          vv.removeListener(s.visualViewportHandler)
        }
        s.visualViewportHandler = null
      }
      if (s.dprMediaQuery && s.dprChangeHandler) {
        if (typeof s.dprMediaQuery.removeEventListener === 'function') {
          s.dprMediaQuery.removeEventListener('change', s.dprChangeHandler)
        } else if (typeof s.dprMediaQuery.removeListener === 'function') {
          s.dprMediaQuery.removeListener(s.dprChangeHandler)
        }
        s.dprMediaQuery = null
        s.dprChangeHandler = null
        s.dprWatchRaw = null
      }
    }
    if (s.canvas && s.contextLostHandler) {
      s.canvas.removeEventListener('webglcontextlost', s.contextLostHandler, false)
      s.contextLostHandler = null
    }
    s.pendingSizeSource = null
    s.pendingScrollSource = null

    // 2. Dispose the renderer (also cancels its internal rAFs) and drop the
    //    reference. A lost context can make delete* calls fail; never let
    //    disposal block canvas removal / Stage fallback.
    if (s.renderer) {
      const r = s.renderer
      // A lost context prevents the normal Registry removal commit.
      if (r.toggleStates?.has('tabbar')) r.removeToggleGroup('tabbar')
      this.#registry.unregister('global:tabbar')
      s.counters.rendererDisposeCalls += 1
      try {
        r.dispose()
        s.counters.rendererDisposed += 1
        s.lastDispose = {
          ok: true,
          rafIdAfter: r.rafId,
          animRafIdAfter: r.animRafId,
        }
      } catch (err) {
        s.counters.rendererDisposeErrors += 1
        s.lastDispose = { ok: false, message: errorMessage(err) }
        console.error('[glass-stage] renderer dispose failed:', err)
      }
      s.renderer = null
    }

    // 3. Release the GL context best-effort. For a mid-constructor failure
    //    there is no renderer reference, so we only have the canvas and the
    //    context it may hold. Reclaims any unreferenced GL object created
    //    before the throw.
    this.#releaseContext()

    // 4. Remove OUR canvas only. Never query/remove any other canvas
    //    (P1-2 TabBar canvas is untouched).
    if (s.canvas) {
      const canvas = s.canvas
      try {
        if (canvas.parentNode) canvas.parentNode.removeChild(canvas)
      } catch (err) {
        console.error('[glass-stage] canvas removal failed:', err)
      }
      s.canvas = null
      s.counters.canvasRemoved += 1
    }
    s.registryAppliedElements = []
    s.initialized = false
  }

  #releaseContext() {
    const s = this.#s
    let gl = s.glRef
    if (!gl && s.canvas) {
      try {
        gl = s.canvas.getContext('webgl') || s.canvas.getContext('experimental-webgl')
      } catch (e) {
        gl = null
      }
    }
    if (!gl) return
    try {
      const lost = typeof gl.isContextLost === 'function' && gl.isContextLost()
      if (!lost) {
        const ext = gl.getExtension('WEBGL_lose_context')
        if (ext) {
          ext.loseContext()
          s.counters.contextDropRequests += 1
        }
      }
    } catch (e) {
      // Best-effort only; fallback must not depend on context teardown.
    }
    s.glRef = null
  }
}
