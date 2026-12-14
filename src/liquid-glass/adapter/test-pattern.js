// Offscreen Canvas test pattern for P0.
//
// Opaque background + saturated colour blocks + fine grid + four corner
// markers (TL red / TR green / BL blue / BR yellow) + mixed CN/EN text.
// `update()` advances the animation phase and redraws in place; the caller
// re-injects the same canvas via renderer.loadWallpaperFromSource(canvas).

const BLOCK_COLORS = [
  '#ff3b30', // red
  '#ff9500', // orange
  '#ffcc00', // yellow
  '#34c759', // green
  '#00c7be', // teal
  '#30b0c7', // cyan
  '#007aff', // blue
  '#af52de', // purple
]

const CORNER_MARKERS = [
  { name: 'TL', color: '#ff0000', x: 0, y: 0 },
  { name: 'TR', color: '#00ff00', x: 1, y: 0 },
  { name: 'BL', color: '#0000ff', x: 0, y: 1 },
  { name: 'BR', color: '#ffff00', x: 1, y: 1 },
]

export function createTestPattern(options = {}) {
  const width = options.width ?? 512
  const height = options.height ?? 512
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d', { alpha: false })
  if (!ctx) throw new Error('createTestPattern: 2D canvas context unavailable')

  const scale = width / 512
  let phase = 0

  function draw() {
    const w = width
    const h = height

    // 1. Opaque dark base (never transparent — a transparent texture would
    //    make the glass sample alpha=0 and render black).
    ctx.fillStyle = '#0b1f1a'
    ctx.fillRect(0, 0, w, h)

    // 2. Colour block matrix, shifting horizontally with the phase.
    const block = Math.round(40 * scale)
    const gap = Math.round(8 * scale)
    const cols = 8
    const rows = 4
    const gridW = cols * block + (cols - 1) * gap
    const startX = Math.round((w - gridW) / 2)
    const startY = Math.round(h * 0.1)
    const shift = (phase % 8) * (block / 4) * scale
    const wrapSpan = gridW + gap

    ctx.save()
    ctx.beginPath()
    ctx.rect(0, 0, w, h)
    ctx.clip()
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const colorIndex = (r * cols + c + phase) % BLOCK_COLORS.length
        ctx.fillStyle = BLOCK_COLORS[colorIndex]
        const y = startY + r * (block + gap)
        const x = startX + c * (block + gap) + shift
        ctx.fillRect(x, y, block, block)
        // Wrap around so the shifting blocks stay continuous.
        ctx.fillRect(x - wrapSpan, y, block, block)
      }
    }
    ctx.restore()

    // 3. Fine grid over everything.
    const step = Math.max(8, Math.round(16 * scale))
    ctx.strokeStyle = 'rgba(255,255,255,0.28)'
    ctx.lineWidth = 1
    ctx.beginPath()
    for (let x = 0; x <= w; x += step) {
      ctx.moveTo(x + 0.5, 0)
      ctx.lineTo(x + 0.5, h)
    }
    for (let y = 0; y <= h; y += step) {
      ctx.moveTo(0, y + 0.5)
      ctx.lineTo(w, y + 0.5)
    }
    ctx.stroke()

    // 4. Four distinct corner markers (orientation check).
    const marker = Math.max(24, Math.round(56 * scale))
    const inset = Math.max(4, Math.round(10 * scale))
    for (const m of CORNER_MARKERS) {
      const mx = m.x === 0 ? inset : w - inset - marker
      const my = m.y === 0 ? inset : h - inset - marker
      ctx.fillStyle = m.color
      ctx.fillRect(mx, my, marker, marker)
      ctx.strokeStyle = '#ffffff'
      ctx.lineWidth = Math.max(2, Math.round(3 * scale))
      ctx.strokeRect(mx + 1, my + 1, marker - 2, marker - 2)
      ctx.fillStyle = 'rgba(0,0,0,0.85)'
      ctx.font = `bold ${Math.round(18 * scale)}px "Segoe UI", Arial, sans-serif`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(m.name, mx + marker / 2, my + marker / 2)
    }

    // 5. Mixed Chinese + English text + phase counter.
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = '#ffffff'
    ctx.strokeStyle = 'rgba(0,0,0,0.85)'
    ctx.lineWidth = Math.max(3, Math.round(4 * scale))
    const titleY = Math.round(h * 0.62)
    ctx.font = `bold ${Math.round(42 * scale)}px "Microsoft YaHei", "PingFang SC", "Segoe UI", sans-serif`
    ctx.strokeText('LIQUID 玻璃 0123', w / 2, titleY)
    ctx.fillText('LIQUID 玻璃 0123', w / 2, titleY)

    ctx.font = `${Math.round(22 * scale)}px "Segoe UI", Arial, sans-serif`
    const phaseText = `phase ${phase}`
    const subY = Math.round(h * 0.74)
    ctx.strokeText(phaseText, w / 2, subY)
    ctx.fillText(phaseText, w / 2, subY)

    // 6. Bottom alignment bar (sharp straight edge for refraction checks).
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(Math.round(w * 0.1), Math.round(h * 0.84), Math.round(w * 0.8), Math.max(2, Math.round(4 * scale)))
    ctx.fillStyle = '#ff3b30'
    ctx.fillRect(Math.round(w * 0.1), Math.round(h * 0.88), Math.round(w * 0.2), Math.max(2, Math.round(4 * scale)))
  }

  draw()

  return {
    canvas,
    width,
    height,
    draw,
    update() {
      phase = (phase + 1) % 8
      draw()
      return phase
    },
    getPhase() {
      return phase
    },
  }
}
