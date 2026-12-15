import type { LiquidGlassRenderer } from './index'

declare module './index' {
  interface LiquidGlassRenderer {
    /** Helper to set SDF uniforms (canvasSize + offset + size + cornerRadii)
     *  for any of the SDF-using programs. */
    setSdfUniforms(
      u: Record<string, WebGLUniformLocation | null>,
      aPosLoc: number,
      r: { x: number; y: number; w: number; h: number },
      cornerRadius: number
    ): void
    /** Render wallpaper or solid background color into fboA. */
    renderBackground(): void
    /** Render wallpaper+scrim+colorControls into dialogBackdropFbo (opaque).
     *  Cached by scrim+cc params. Used by the dialog card's 2-pass blur path. */
    renderDialogBackdrop(
      scrim: [number, number, number, number],
      brightness: number,
      contrast: number,
      saturation: number
    ): void
  }
}

export const backgroundMethods = {
  /** Helper to set SDF uniforms (canvasSize + offset + size + cornerRadii)
   *  for any of the SDF-using programs. */
  setSdfUniforms(
    this: LiquidGlassRenderer,
    u: Record<string, WebGLUniformLocation | null>,
    aPosLoc: number,
    r: { x: number; y: number; w: number; h: number },
    cornerRadius: number
  ) {
    const gl = this.gl
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuffer)
    gl.enableVertexAttribArray(aPosLoc)
    gl.vertexAttribPointer(aPosLoc, 2, gl.FLOAT, false, 0, 0)
    gl.uniform2f(u['uCanvasSize'], this.canvas.width, this.canvas.height)
    gl.uniform2f(u['uOffset'], r.x * this.dpr, r.y * this.dpr)
    gl.uniform2f(u['uSize'], r.w * this.dpr, r.h * this.dpr)
    gl.uniform4f(
      u['uCornerRadii'],
      cornerRadius * this.dpr,
      cornerRadius * this.dpr,
      cornerRadius * this.dpr,
      cornerRadius * this.dpr
    )
  },

  /** Render wallpaper or solid background color into fboA.
   *  Also renders into wallpaperBlurFbo so it's always clean wallpaper
   *  (never composited with elements) — used by the blur cache. */
  renderBackground(this: LiquidGlassRenderer) {
    const gl = this.gl
    if (this.transparentCanvas) {
      // [LOCAL PATCH S2A — see vendor/VENDOR.md §3.8] Transparent stage mode:
      // clear the scene FBO to (0,0,0,0) instead of painting a wallpaper /
      // solid background. The canvas then stays transparent wherever nothing
      // was drawn, so a global stage can overlay a DOM page without hiding it.
      // A fullscreen wallpaper must NOT be used in this mode (it would make
      // the canvas opaque again).
      this.bindFBO(this.fboA)
      gl.disable(gl.SCISSOR_TEST)
      // [LOCAL PATCH S2B-ROUTE — see vendor/VENDOR.md §3.10] Avoid a WebGL
      // framebuffer/texture feedback loop on the transparent path. The
      // previous frame's final blit (drawCopy(curTex)) leaves the scene
      // texture (fboATex) bound on texture unit 0; after a route round-trip
      // the re-registered plain-rect elements draw into fboA whose colour
      // attachment IS fboATex. The plain-rect program declares the
      // uContinuousSdf sampler (defaults to unit 0), so every such draw hit
      // a feedback loop and was silently DROPPED by WebGL — making the hero
      // gradient / card backdrop disappear after returning to Home. Clear
      // unit 0 exactly like the solid-background (R-31) and wallpaper paths.
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, null)
      gl.clearColor(0, 0, 0, 0)
      gl.clear(gl.COLOR_BUFFER_BIT)
      return
    }
    this.bindFBO(this.fboA)
    gl.disable(gl.BLEND)
    if (this.backgroundColor) {
      const [r, g, b] = this.backgroundColor
      // [LOCAL PATCH R31 — see vendor/VENDOR.md §3.5] Avoid a WebGL
      // framebuffer/texture feedback loop. The previous frame's final blit
      // (drawCopy(curTex)) leaves the scene texture (fboATex) bound on
      // texture unit 0, and fboA's colour attachment IS that texture.
      // Any program with an active sampler on unit 0 (e.g. the plain-rect
      // program's uContinuousSdf, which defaults to unit 0) would then hit
      // a feedback loop, and WebGL silently DROPS such a draw — which made
      // non-glass scene elements disappear after the first frame whenever a
      // solid background colour was used. The wallpaper branch below already
      // rebinds unit 0 (to the wallpaper texture), so the solid-fill branch
      // must clear it too.
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, null)
      this.drawSolidFill(r, g, b, 1)
    } else {
      gl.useProgram(this.wallpaperProgram)
      gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuffer)
      gl.enableVertexAttribArray(this.aPosLocWp)
      gl.vertexAttribPointer(this.aPosLocWp, 2, gl.FLOAT, false, 0, 0)
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, this.wallpaperTexture!)
      gl.uniform1i(this.uWp['uBackdrop'], 0)
      gl.uniform2f(this.uWp['uCanvasSize'], this.canvas.width, this.canvas.height)
      gl.uniform2f(this.uWp['uWallpaperSize'], this.wallpaperSize[0], this.wallpaperSize[1])
      gl.drawArrays(gl.TRIANGLES, 0, 6)
      // Also render to wallpaperBlurFbo (clean copy for blur cache).
      // Only once per frame — no extra cost when cache hits.
      if (this.wallpaperBlurFbo) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.wallpaperBlurFbo)
        gl.viewport(0, 0, this.fboW, this.fboH)
        gl.disable(gl.SCISSOR_TEST)
        gl.drawArrays(gl.TRIANGLES, 0, 6)
      }
    }
  },

  /** Render wallpaper+scrim+colorControls into dialogBackdropFbo as ONE OPAQUE
   *  layer (alpha=1), replicating the original's LayerBackdrop (wallpaper+scrim)
   *  with colorControls applied — matching the original's colorControls→blur→lens
   *  effects order. The dialog card (backdropFbo + useSeparableBlur) 2-pass blurs
   *  this FBO then does lens refraction.
   *
   *  Order: wallpaper (opaque) → scrim (glBlendFuncSeparate, correct alpha) →
   *  colorControls (fullscreen pass). Cached by scrim+cc params. */
  renderDialogBackdrop(
    this: LiquidGlassRenderer,
    scrim: [number, number, number, number],
    brightness: number,
    contrast: number,
    saturation: number
  ) {
    const key = `${scrim.join(',')}|${brightness},${contrast},${saturation}`
    if (this.dialogBackdropKey === key) return  // cached
    this.dialogBackdropKey = key
    const gl = this.gl
    // Step 1: paint wallpaper (opaque) into dialogBackdropFbo.
    this.bindFBO(this.dialogBackdropFbo!)
    gl.disable(gl.BLEND)
    if (this.backgroundColor) {
      const [r, g, b] = this.backgroundColor
      this.drawSolidFill(r, g, b, 1)
    } else {
      gl.useProgram(this.wallpaperProgram)
      gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuffer)
      gl.enableVertexAttribArray(this.aPosLocWp)
      gl.vertexAttribPointer(this.aPosLocWp, 2, gl.FLOAT, false, 0, 0)
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, this.wallpaperTexture!)
      gl.uniform1i(this.uWp['uBackdrop'], 0)
      gl.uniform2f(this.uWp['uCanvasSize'], this.canvas.width, this.canvas.height)
      gl.uniform2f(this.uWp['uWallpaperSize'], this.wallpaperSize[0], this.wallpaperSize[1])
      gl.drawArrays(gl.TRIANGLES, 0, 6)
    }
    // Step 2: composite scrim via glBlendFuncSeparate (correct SrcOver alpha,
    // no src.a² squaring) so the FBO alpha stays 1.
    if (scrim[3] > 0.001) {
      gl.enable(gl.BLEND)
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
      this.drawSolidFill(scrim[0], scrim[1], scrim[2], scrim[3])
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
    }
    // Step 3: colorControls (fullscreen pass) — applied to the opaque
    // wallpaper+scrim, BEFORE blur. Faithful to colorControls→blur→lens order.
    // Ping-pong through blurFboA to avoid reading/writing dialogBackdropFbo.
    this.bindFBO(this.blurFboA!)
    this.drawColorControls(this.dialogBackdropTex!, brightness, contrast, saturation)
    // Copy blurred-cc result back to dialogBackdropFbo so the 2-pass blur in
    // the useSeparableBlur path can blur it.
    this.bindFBO(this.dialogBackdropFbo!)
    this.drawCopy(this.blurFboATex!)
  },
}
