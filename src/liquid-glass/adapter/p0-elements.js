// Minimal GlassElementConfig factories for P0.
// Every REQUIRED field from migration-docs/06-p0-validation-plan.md §4.2 is
// provided explicitly (tintColor / surfaceColor are dereferenced without
// guards by the element pass, so they must never be omitted).

export const P0_GLASS_ID = 'p0-glass'
export const P0_SCENE_IDS = ['p0-bar-top', 'p0-text-scene', 'p0-grid']

const DEFAULT_HIGHLIGHT = {
  mode: 0,
  color: [1, 1, 1],
  angle: (45 * Math.PI) / 180,
  falloff: 1,
  alpha: 0.5,
  widthDp: 0.5,
}

// Shared zeroed glass params for non-glass (plain-rect / text) elements —
// mirrors upstream catalog/helpers-elements.ts makeText / makePlainRect.
function zeroGlassFields(rect) {
  return {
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
    scroll: false,
  }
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
    // A1: glass samples the injected wallpaper texture directly (true).
    // A2: glass samples the renderer-drawn scene FBO (false).
    independentBackdrop: true,
    ...rest,
    rect,
  }
}

/** Scene element 1 — horizontal colour bar drawn by the renderer. */
export function makeP0BarTop(overrides = {}) {
  const { rect: rectOverride, ...rest } = overrides
  const rect = { x: 24, y: 92, w: 384, h: 34, ...(rectOverride || {}) }
  return {
    id: 'p0-bar-top',
    kind: 'plain-rect',
    ...zeroGlassFields(rect),
    plainRect: { color: [1, 0.76, 0.03, 1] },
    ...rest,
    rect,
  }
}

/** Scene element 2 — text rasterised by the renderer's Canvas2D path. */
export function makeP0TextScene(overrides = {}) {
  const { rect: rectOverride, ...rest } = overrides
  const rect = { x: 40, y: 138, w: 352, h: 40, ...(rectOverride || {}) }
  return {
    id: 'p0-text-scene',
    kind: 'text',
    ...zeroGlassFields(rect),
    text: {
      content: '玻璃后面的场景 SCENE 42',
      color: [0.25, 1, 0.55, 1],
      fontSizePx: 24,
      fontWeight: 800,
      align: 'center',
      wrap: false,
      paddingPx: 0,
      valign: 'center',
      halo: 'dark',
    },
    ...rest,
    rect,
  }
}

/**
 * Scene element 3 — row of thin vertical bars used to read off refraction
 * displacement. plain-rect can only draw ONE solid rounded rect, so this is
 * a `text` element drawn by the renderer's text rasteriser (still 100%
 * renderer-drawn scene content, no DOM / screenshot involved).
 */
export function makeP0Grid(overrides = {}) {
  const { rect: rectOverride, ...rest } = overrides
  const rect = { x: 96, y: 188, w: 240, h: 26, ...(rectOverride || {}) }
  return {
    id: 'p0-grid',
    kind: 'text',
    ...zeroGlassFields(rect),
    text: {
      content: '| | | | | | | | | | | | | | | | |',
      color: [1, 1, 1, 1],
      fontSizePx: 22,
      fontWeight: 800,
      align: 'center',
      wrap: false,
      paddingPx: 0,
      valign: 'center',
      halo: 'dark',
    },
    ...rest,
    rect,
  }
}

/**
 * Element list for the selected sampling mode.
 * Array order = z order: scene elements first, glass last (on top).
 */
export function buildP0Elements(mode) {
  if (mode === 'A2') {
    return [
      makeP0BarTop(),
      makeP0TextScene(),
      makeP0Grid(),
      makeP0Glass({ independentBackdrop: false }),
    ]
  }
  return [makeP0Glass({ independentBackdrop: true })]
}
