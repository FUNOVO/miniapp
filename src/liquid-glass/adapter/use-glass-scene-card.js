import { inject, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { GLASS_STAGE_SERVICE } from '../host/glass-stage-service.js'

// S2-A/S2-C adapter: renders ONE real DOM card's visual surface with the
// global WebGL stage (upstream glass-shape body sampling the internal Scene FBO).
//
// Design notes
//  - Two registry owners are used because a registry entry has ONE layer:
//      · sceneOwnerId  → layer 'scene'     : the page backdrop behind the card
//                                          (the surface the glass refracts)
//      · glassOwnerId  → layer 'page-glass': the glass body of the card itself
//    The glass element uses independentBackdrop:false, so it samples the
//    renderer's INTERNAL scene FBO (no DOM screenshot, no external texture).
//  - Coordinates follow migration-docs/10 §7.1: the card is a scrolling page
//    element, so its scene rect is stored in DOCUMENT coordinates and marked
//    scroll:true — the renderer then derives the screen position as
//    `rect.y - scrollY`, so scrolling needs no re-registration.
//  - The DOM keeps the card's text/layout; the DOM background/shadow are
//    handed over to the WebGL surface only while the element is registered
//    (attribute `data-glass-scene="on"`). Removing the attribute restores the
//    original CSS card — that is the fallback when the Stage is unavailable.

const DEFAULT_HIGHLIGHT = {
  mode: 0,
  color: [1, 1, 1],
  angle: Math.PI / 4,
  falloff: 1,
  alpha: 0.5,
  widthDp: 0.5,
}

const DEFAULT_SHADOW = {
  radius: 30,
  alpha: 0.07,
  offsetX: 0,
  offsetY: 10,
  color: [20 / 255, 42 / 255, 35 / 255],
}

function resolveElement(value) {
  if (!value) return null
  if (value.nodeType === 1) return value
  const el = value.$el
  return el && el.nodeType === 1 ? el : null
}

export function useGlassSceneCard(elRef, options = {}) {
  const service = inject(GLASS_STAGE_SERVICE, null)
  const sceneOwnerId = options.sceneOwnerId
  const glassOwnerId = options.glassOwnerId
  const glassLayer = options.layer || 'page-glass'
  const sceneLayer = options.sceneLayer || 'scene'
  const backdropColor = options.backdropColor || [244 / 255, 246 / 255, 243 / 255, 1]
  const backdropPadding = options.backdropPadding ?? 8
  const includeBackdrop = options.includeBackdrop !== false
  const cornerRadius = options.cornerRadius ?? 16
  const surfaceColor = options.surfaceColor
    ? [...options.surfaceColor]
    : [1, 1, 1, 0.86]
  // S2-C: optional upstream glass-shape optical parameters. Defaults keep the
  // exact S2-A card configuration when omitted.
  const depthEffect = options.depthEffect ?? false
  const chromaticAberration = options.chromaticAberration ?? false
  const saturation = options.saturation ?? 1
  const brightness = options.brightness ?? 0
  const contrast = options.contrast ?? 1
  const highlightSource = options.highlight === undefined ? DEFAULT_HIGHLIGHT : options.highlight
  const outerShadowSource = options.outerShadow === undefined ? DEFAULT_SHADOW : options.outerShadow
  const innerShadowSource = options.innerShadow === undefined ? null : options.innerShadow

  const active = ref(false)
  let sceneRegistered = false
  let glassRegistered = false
  let observer = null
  let connectedCheckTimer = null

  function buildElements(viewport, rect) {
    const x = rect.left - viewport.stageRect.left
    const y = rect.top + (window.scrollY || 0) - viewport.stageRect.top
    const w = rect.width
    const h = rect.height

    // S2-B: when a real page background (e.g. the Home hero gradient) is
    // already in the Scene above/behind this card's overlap region, clip the
    // flat page-background backdrop to start at that boundary so the glass
    // samples the real background there instead of this solid fallback.
    let backdropTop = y - backdropPadding
    const backdropBottom = y + h + backdropPadding
    let backdropClippedTop = false
    if (includeBackdrop && typeof options.backdropTopBoundary === 'function') {
      const boundary = options.backdropTopBoundary(viewport)
      if (Number.isFinite(boundary) && boundary > backdropTop) {
        backdropTop = Math.min(boundary, backdropBottom - 1)
        backdropClippedTop = true
      }
    }
    const backdropCornerRadius = cornerRadius + backdropPadding

    const backdrop = includeBackdrop
      ? {
          id: `${sceneOwnerId}:backdrop`,
          kind: 'plain-rect',
          rect: {
            x: x - backdropPadding,
            y: backdropTop,
            w: w + backdropPadding * 2,
            h: Math.max(1, backdropBottom - backdropTop),
          },
          cornerRadius: backdropCornerRadius,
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
          scroll: true,
          independentBackdrop: false,
          plainRect: {
            color: backdropColor,
            ...(backdropClippedTop
              ? { cornerRadii: [0, 0, backdropCornerRadius, backdropCornerRadius] }
              : {}),
          },
        }
      : null

    const glass = {
      id: `${glassOwnerId}:glass`,
      kind: 'glass-shape',
      rect: { x, y, w, h },
      cornerRadius,
      refractionHeight: options.refractionHeight ?? 10,
      refractionAmount: options.refractionAmount ?? -10,
      depthEffect,
      chromaticAberration,
      blurRadius: options.blurRadius ?? 6,
      saturation,
      brightness,
      contrast,
      tintColor: [0, 0, 0, 0],
      surfaceColor: [...surfaceColor],
      highlight: highlightSource
        ? { ...highlightSource, color: [...highlightSource.color] }
        : null,
      outerShadow: outerShadowSource
        ? { ...outerShadowSource, color: [...outerShadowSource.color] }
        : null,
      innerShadow: innerShadowSource
        ? {
            ...innerShadowSource,
            ...(innerShadowSource.color ? { color: [...innerShadowSource.color] } : {}),
          }
        : null,
      label: '',
      labelColor: [0, 0, 0, 1],
      showChevron: false,
      isInteractive: false,
      scroll: true,
      // Sample the renderer's internal scene FBO (never a DOM screenshot).
      independentBackdrop: false,
    }

    return { backdrop, glass }
  }

  function registerOwner(ownerId, layer, element) {
    const ok = service.register(ownerId, { layer, elements: [element] })
    if (!ok) throw new Error(`register(${ownerId}) returned false`)
  }

  function updateOwner(ownerId, element) {
    const ok = service.update(ownerId, [element])
    if (!ok) throw new Error(`update(${ownerId}) returned false`)
  }

  function measure() {
    const el = resolveElement(elRef.value)
    if (!el || !service || !service.available) return
    const viewport = service.getViewport()
    if (!viewport || !viewport.stageRect) return
    const rect = el.getBoundingClientRect()
    if (!(rect.width > 0) || !(rect.height > 0)) return
    const { backdrop, glass } = buildElements(viewport, rect)
    try {
      if (includeBackdrop) {
        if (!sceneRegistered) {
          registerOwner(sceneOwnerId, sceneLayer, backdrop)
          sceneRegistered = true
        } else {
          updateOwner(sceneOwnerId, backdrop)
        }
      }
      if (!glassRegistered) {
        registerOwner(glassOwnerId, glassLayer, glass)
        glassRegistered = true
      } else {
        updateOwner(glassOwnerId, glass)
      }
      el.setAttribute('data-glass-scene', 'on')
      active.value = true
      // Guard against a conditional card that is added and removed within the
      // same tick (e.g. stale reactive data rendered on mount, then cleared by
      // an onMounted loader before the post-flush ref watcher observes it):
      // the watcher can coalesce null -> element -> null into no callback, so
      // re-check connectivity on the next macrotask and release any owners.
      if (connectedCheckTimer !== null) clearTimeout(connectedCheckTimer)
      connectedCheckTimer = setTimeout(() => {
        connectedCheckTimer = null
        if (!el.isConnected) {
          const current = resolveElement(elRef.value)
          if (!current || current === el) release()
        }
      }, 0)
    } catch (err) {
      console.error('[glass-scene-card] scene registration failed:', err)
      release()
    }
  }

  /** Remove the WebGL surface and restore the plain DOM card. */
  function release() {
    if (connectedCheckTimer !== null) {
      clearTimeout(connectedCheckTimer)
      connectedCheckTimer = null
    }
    const el = resolveElement(elRef.value)
    if (el) el.removeAttribute('data-glass-scene')
    active.value = false
    if (service) {
      // Clean up each owner independently: a failure while unregistering one
      // owner must not leave the other owner behind (partial registration).
      if (sceneRegistered) {
        try {
          service.unregister(sceneOwnerId)
        } catch (err) {
          console.error('[glass-scene-card] scene owner unregistration failed:', err)
        }
      }
      if (glassRegistered) {
        try {
          service.unregister(glassOwnerId)
        } catch (err) {
          console.error('[glass-scene-card] glass owner unregistration failed:', err)
        }
      }
    }
    sceneRegistered = false
    glassRegistered = false
  }

  function onWindowResize() {
    measure()
  }

  function observeTargets(observer, el) {
    let node = el
    while (node && node !== document.documentElement) {
      try {
        observer.observe(node, { box: 'border-box' })
      } catch (e) {
        observer.observe(node)
      }
      if (node === document.body) break
      node = node.parentElement
    }
  }

  function connectObserver(el) {
    if (!observer) return
    observer.disconnect()
    if (el) observeTargets(observer, el)
  }

  onMounted(() => {
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => measure())
      // Observe the card box AND its ancestor chain (border-box): a change in
      // content above the card (e.g. a taller hero / an announcement bar)
      // moves the card without resizing it, so observing only the card (or
      // body content-box when the page is shorter than the viewport) misses
      // the position change.
      connectObserver(resolveElement(elRef.value))
    }
    measure()
    if (typeof window !== 'undefined') window.addEventListener('resize', onWindowResize, false)
  })

  // Conditional cards (e.g. `.next-card` rendered only while an upcoming
  // reservation exists): the template ref appears/disappears after mount.
  // Attach observers and register when it appears; release its owners when it
  // disappears so no stale owner/element remains in the Registry.
  watch(
    elRef,
    (value) => {
      const el = resolveElement(value)
      connectObserver(el)
      if (!el) {
        release()
        return
      }
      measure()
    },
    { flush: 'post' },
  )

  onBeforeUnmount(() => {
    if (observer) {
      observer.disconnect()
      observer = null
    }
    if (typeof window !== 'undefined') window.removeEventListener('resize', onWindowResize, false)
    release()
  })

  // The Stage may become available later (init) or fail later (context lost):
  // re-register on availability, fall back to the DOM card when it is gone.
  if (service) {
    watch(
      () => service.available,
      (available) => {
        if (available) measure()
        else release()
      },
    )
  }

  return { active, measure, release }
}
