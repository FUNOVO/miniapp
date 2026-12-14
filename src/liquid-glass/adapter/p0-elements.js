// Minimal GlassElementConfig factories for P0.
// Every REQUIRED field from migration-docs/06-p0-validation-plan.md §4.2 is
// provided explicitly (tintColor / surfaceColor are dereferenced without
// guards by the element pass, so they must never be omitted).

export const P0_GLASS_ID = 'p0-glass'

const DEFAULT_HIGHLIGHT = {
  mode: 0,
  color: [1, 1, 1],
  angle: (45 * Math.PI) / 180,
  falloff: 1,
  alpha: 0.5,
  widthDp: 0.5,
}

export function makeP0Glass(overrides = {}) {
  const { rect: rectOverride, ...rest } = overrides
  const rect = { x: 96, y: 72, w: 240, h: 150, ...(rectOverride || {}) }
  return {
    id: P0_GLASS_ID,
    kind: 'button',
    cornerRadius: 28,
    refractionHeight: 12,
    refractionAmount: -24,
    depthEffect: false,
    chromaticAberration: true,
    blurRadius: 8,
    saturation: 1.5,
    brightness: 0,
    contrast: 1,
    tintColor: [0, 0, 0, 0],
    surfaceColor: [0, 0, 0, 0],
    highlight: { ...DEFAULT_HIGHLIGHT, color: [...DEFAULT_HIGHLIGHT.color] },
    outerShadow: null,
    innerShadow: null,
    label: 'Liquid Glass',
    labelColor: [1, 1, 1, 1],
    showChevron: false,
    isInteractive: true,
    scroll: false,
    // A1: glass samples the injected wallpaper texture directly.
    // S6 switches this to false to sample the renderer-drawn scene FBO.
    independentBackdrop: true,
    ...rest,
    rect,
  }
}
