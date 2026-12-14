import { LiquidGlassRenderer } from '../vendor/renderer/index.ts'

// The 19 WebGL programs created in LiquidGlassRenderer's constructor
// (vendor/renderer/index.ts). Listed explicitly so P0 can verify that every
// original program was created and linked — never silently skipped.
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

/** Read diagnostic info straight from the renderer + GL context. */
export function inspectRenderer(renderer) {
  const gl = renderer.gl
  const dbg = gl.getExtension('WEBGL_debug_renderer_info')
  const rendererName = dbg
    ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)
    : gl.getParameter(gl.RENDERER)
  const programs = PROGRAM_FIELDS.map((field) => {
    const prog = renderer[field]
    const exists = !!prog
    const linked = exists ? !!gl.getProgramParameter(prog, gl.LINK_STATUS) : false
    return { field, exists, linked }
  })
  return {
    webglVersion: gl.getParameter(gl.VERSION),
    glslVersion: gl.getParameter(gl.SHADING_LANGUAGE_VERSION),
    glRenderer: String(rendererName || ''),
    glVendor: String(gl.getParameter(gl.VENDOR) || ''),
    maxTextureImageUnits: gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS),
    maxCombinedTextureImageUnits: gl.getParameter(gl.MAX_COMBINED_TEXTURE_IMAGE_UNITS),
    maxTextureSize: gl.getParameter(gl.MAX_TEXTURE_SIZE),
    contextLost: gl.isContextLost(),
    programs,
    programCount: programs.filter((p) => p.exists).length,
    linkedProgramCount: programs.filter((p) => p.linked).length,
    dpr: renderer.dpr,
    canvasPixelSize: [renderer.canvas.width, renderer.canvas.height],
    cssSize: [renderer.cssWidth, renderer.cssHeight],
    fboSize: [renderer.fboW, renderer.fboH],
    rafId: renderer.rafId,
    animRafId: renderer.animRafId,
  }
}

/**
 * Minimal renderer host for P0.
 *
 * Responsibilities (and ONLY these):
 *   1. construct LiquidGlassRenderer and verify the WebGL context
 *   2. set dpr + blurDownsample BEFORE the first resize()
 *   3. call resize()
 *   4. expose the renderer
 *   5. dispose()
 *
 * It does NOT replicate React host logic, does NOT add a state-sync system,
 * and does NOT own the renderer's internal rAF animation loops.
 */
export function createRendererHost(canvas, options = {}) {
  if (!canvas) throw new Error('createRendererHost: canvas is required')

  let renderer
  try {
    renderer = new LiquidGlassRenderer(canvas)
  } catch (err) {
    console.error('[glass-lab] LiquidGlassRenderer constructor failed:', err)
    throw err
  }
  const gl = renderer.gl
  if (!gl || gl.isContextLost()) {
    throw new Error('createRendererHost: WebGL context unavailable')
  }

  // dpr + blurDownsample must be assigned BEFORE the first resize():
  // resize() only sets a default dpr when `dpr <= 0` (methods-wallpaper.ts:271-276)
  // and resizeFBOs() sizes blur FBOs from blurDownsample (methods-fbo.ts).
  const deviceDpr =
    typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1
  const maxDpr = options.maxDpr ?? 2
  renderer.dpr = Math.max(1, Math.min(deviceDpr, maxDpr))
  renderer.blurDownsample = options.blurDownsample ?? 4

  const cssW =
    options.width ??
    Math.max(1, Math.round(canvas.clientWidth || canvas.parentElement?.clientWidth || 1))
  const cssH =
    options.height ??
    Math.max(1, Math.round(canvas.clientHeight || canvas.parentElement?.clientHeight || 1))
  renderer.resize(cssW, cssH)

  return {
    renderer,
    gl,

    resize(width, height) {
      if (!(width > 0) || !(height > 0)) return
      renderer.resize(width, height)
    },

    inspect() {
      return inspectRenderer(renderer)
    },

    dispose() {
      renderer.dispose()
      return {
        rafId: renderer.rafId,
        animRafId: renderer.animRafId,
      }
    },
  }
}
