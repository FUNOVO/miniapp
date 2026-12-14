import { LiquidGlassRenderer } from '../vendor/renderer/index.ts'

// S1-A: the ONLY manager of the application-level global renderer.
// One Host owns exactly one canvas + WebGL context + LiquidGlassRenderer.
// The renderer instance is kept in a private field and is NEVER exposed to
// business components (see migration-docs/11-s1-a-global-glass-stage-foundation.md).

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

  constructor(options = {}) {
    this.#options = {
      surface: options.surface || null,
      maxDpr: options.maxDpr ?? 2,
      blurDownsample: options.blurDownsample ?? 4,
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
      blurDownsample: this.#options.blurDownsample,
      cssW: 0,
      cssH: 0,
      canvasPixelW: 0,
      canvasPixelH: 0,
      fboW: 0,
      fboH: 0,
      glInfo: null,
      programs: null,
      resizeObserver: null,
      contextLostHandler: null,
      windowResizeHandler: null,
      initStartedAt: 0,
      readyAt: null,
      lastDispose: null,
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
        contextLostEvents: 0,
        contextDropRequests: 0,
        failures: 0,
        disposeCalls: 0,
        repeatedDisposeNoops: 0,
      },
    }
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
        renderer = new LiquidGlassRenderer(canvas)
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
      this.#attachResizeListeners()

      s.initialized = true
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
          toggleGroupCount: r.toggleStates ? r.toggleStates.size : 0,
          blurCacheSize: r.backdropBlurCache ? r.backdropBlurCache.size : 0,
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
      live,
      stats: {
        ...s.counters,
        initDurationMs: s.readyAt !== null ? Math.round((s.readyAt - s.initStartedAt) * 100) / 100 : null,
        lastDispose: s.lastDispose ? { ...s.lastDispose } : null,
      },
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

  #attachResizeListeners() {
    const s = this.#s
    if (typeof ResizeObserver !== 'undefined' && s.surface) {
      s.resizeObserver = new ResizeObserver(() => this.#syncSize('resize-observer'))
      s.resizeObserver.observe(s.surface)
    }
    if (typeof window !== 'undefined') {
      s.windowResizeHandler = () => this.#syncSize('window-resize')
      window.addEventListener('resize', s.windowResizeHandler, false)
    }
  }

  #syncSize(source) {
    const s = this.#s
    if (s.disposed || s.failed || !s.initialized || !s.renderer) return
    const size = this.#measure()
    if (!(size.width > 0) || !(size.height > 0)) return
    this.#applyResize(size.width, size.height, source)
  }

  #applyResize(width, height, source) {
    const s = this.#s
    const r = s.renderer
    if (!r || s.disposed || s.failed || !s.initialized) return
    if (!(width > 0) || !(height > 0)) return
    const nextDpr = computeDpr(this.#options.maxDpr)
    const sizeChanged = width !== s.cssW || height !== s.cssH
    const dprChanged = nextDpr !== s.dpr
    if (!sizeChanged && !dprChanged) return
    try {
      if (dprChanged) {
        s.dpr = nextDpr
        r.dpr = nextDpr
      }
      s.counters.rendererResizeCalls += 1
      r.resize(width, height)
      this.#captureRendererGeometry()
    } catch (err) {
      this.#fail('resize', err)
    }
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
    const s = this.#s

    // 1. Remove listeners / observers created by this Host.
    if (s.resizeObserver) {
      try {
        s.resizeObserver.disconnect()
      } catch (e) {
        // Ignore: teardown must continue.
      }
      s.resizeObserver = null
    }
    if (s.windowResizeHandler && typeof window !== 'undefined') {
      window.removeEventListener('resize', s.windowResizeHandler, false)
      s.windowResizeHandler = null
    }
    if (s.canvas && s.contextLostHandler) {
      s.canvas.removeEventListener('webglcontextlost', s.contextLostHandler, false)
      s.contextLostHandler = null
    }

    // 2. Dispose the renderer (also cancels its internal rAFs) and drop the
    //    reference. A lost context can make delete* calls fail; never let
    //    disposal block canvas removal / Stage fallback.
    if (s.renderer) {
      const r = s.renderer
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
