// S1-B: central element registry owned exclusively by GlassRendererHost.
//
// Why this exists: vendor LiquidGlassRenderer.setElements() is a FULL-TABLE
// REPLACE (methods-elements.ts). A component must never submit its own array
// directly: doing so would drop every other component's elements and wipe
// their buttonStates / fgTextures / elFboCache entries. The registry keeps one
// entry per ownerId and builds the complete, deterministically ordered table
// (layer order -> monotonic register seq), then Host commits it in one
// setElements() call per microtask batch.
//
// The registry NEVER touches the renderer. It only produces a plain plan for
// Host's commit callback: elements, removedGroupIds (D4), sceneChanged flag
// (cache ownership boundary). The renderer/GL stays invisible from here.

export const GLASS_LAYER_ORDER = Object.freeze({
  scene: 0,
  'page-glass': 10,
  fixed: 20,
  overlay: 30,
})

// GlassElementConfig fields that reference a toggle/slider/tab groupId
// (vendor/renderer/types.ts:247-402). Every referenced groupId is owned by the
// element's owner, so unregister/update can remove exactly its own groups.
const GROUP_FIELDS = Object.freeze([
  'isToggleKnob',
  'isToggleTrack',
  'isSliderFill',
  'isBottomTabContainer',
  'isBottomTabContent',
  'isBottomTabIndicator',
])

function registryError(message) {
  const err = new Error(`[glass-registry] ${message}`)
  err.name = 'GlassRegistryError'
  return err
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim() !== ''
}

function assertOwnerId(ownerId) {
  if (!isNonEmptyString(ownerId)) {
    throw registryError('ownerId must be a non-empty string')
  }
}

function assertLayer(layer) {
  if (!Object.prototype.hasOwnProperty.call(GLASS_LAYER_ORDER, layer)) {
    throw registryError(
      `invalid layer "${String(layer)}" (expected one of: ${Object.keys(GLASS_LAYER_ORDER).join(', ')})`,
    )
  }
}

/** Deterministic, key-order-independent serialization used for change detection. */
function canonicalize(value) {
  if (value === null) return 'null'
  const type = typeof value
  if (type === 'undefined') return 'undefined'
  if (type === 'string' || type === 'number' || type === 'boolean') {
    const serialized = JSON.stringify(value)
    return serialized === undefined ? 'null' : serialized
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalize).join(',')}]`
  }
  if (type === 'object') {
    const keys = Object.keys(value).sort()
    const parts = []
    for (const key of keys) {
      parts.push(`${JSON.stringify(key)}:${canonicalize(value[key])}`)
    }
    return `{${parts.join(',')}}`
  }
  return JSON.stringify(String(value))
}

/**
 * Minimal ownership clone: element configs are JSON-like (plain objects,
 * arrays and primitives). We deliberately do NOT use structuredClone (it can
 * reject DOM/unsupported fields and changes semantics) and do NOT freeze
 * caller objects. Anything that is not a plain object/array/primitives is
 * rejected at the registry boundary, so the registry owns an immutable-by-
 * convention snapshot of each config and external mutation cannot bypass
 * update() or desynchronize canonicalize()/applied state.
 */
function cloneConfig(value, seen = new WeakSet()) {
  if (value === null) return null
  const type = typeof value
  if (type === 'string' || type === 'number' || type === 'boolean' || type === 'undefined') {
    return value
  }
  if (type !== 'object') {
    throw registryError(`unsupported element config value of type ${type}`)
  }
  if (seen.has(value)) {
    throw registryError('cyclic element config is not supported')
  }
  seen.add(value)
  let clone
  if (Array.isArray(value)) {
    clone = value.map((item) => cloneConfig(item, seen))
  } else {
    const proto = Object.getPrototypeOf(value)
    if (proto !== Object.prototype && proto !== null) {
      throw registryError('non-plain object in element config is not supported')
    }
    clone = {}
    for (const key of Object.keys(value)) {
      clone[key] = cloneConfig(value[key], seen)
    }
  }
  seen.delete(value)
  return clone
}

function validateAndCopyElements(elements) {
  if (!Array.isArray(elements)) {
    throw registryError('elements must be an array')
  }
  const seen = new Set()
  const copy = new Array(elements.length)
  for (let i = 0; i < elements.length; i++) {
    const el = cloneConfig(elements[i])
    if (!el || typeof el !== 'object' || Array.isArray(el)) {
      throw registryError(`elements[${i}] must be an object`)
    }
    if (!isNonEmptyString(el.id)) {
      throw registryError(`elements[${i}].id must be a non-empty string`)
    }
    if (seen.has(el.id)) {
      throw registryError(`duplicate element id "${el.id}" inside the same owner`)
    }
    seen.add(el.id)
    copy[i] = el
  }
  return copy
}

function deriveGroupIds(elements) {
  const groups = new Set()
  for (const el of elements) {
    for (const field of GROUP_FIELDS) {
      const spec = el[field]
      if (spec === undefined || spec === null) continue
      if (typeof spec !== 'object' || Array.isArray(spec) || !isNonEmptyString(spec.groupId)) {
        throw registryError(
          `element "${el.id}" field ${field} must be an object with a non-empty string groupId`,
        )
      }
      groups.add(spec.groupId)
    }
  }
  return groups
}

/**
 * Optional declarative config.groupIds must list EXACTLY the groupIds
 * referenced by the owner's elements (no missing, no extra). Omitting it
 * derives the same set automatically.
 */
function validateDeclaredGroupIds(declared, derived) {
  if (declared === undefined || declared === null) {
    return [...derived].sort()
  }
  const isList = Array.isArray(declared) || declared instanceof Set
  if (!isList) {
    throw registryError('config.groupIds must be an array or Set when provided')
  }
  const declaredSet = new Set()
  for (const groupId of declared) {
    if (!isNonEmptyString(groupId)) {
      throw registryError('config.groupIds entries must be non-empty strings')
    }
    if (declaredSet.has(groupId)) {
      throw registryError(`duplicate groupId "${groupId}" in config.groupIds`)
    }
    declaredSet.add(groupId)
  }
  for (const groupId of declaredSet) {
    if (!derived.has(groupId)) {
      throw registryError(
        `config.groupIds contains "${groupId}" which is not referenced by any element`,
      )
    }
  }
  for (const groupId of derived) {
    if (!declaredSet.has(groupId)) {
      throw registryError(
        `config.groupIds is missing element-referenced groupId "${groupId}"`,
      )
    }
  }
  return [...derived].sort()
}

function cloneEntry(entry) {
  return {
    ownerId: entry.ownerId,
    layer: entry.layer,
    layerOrder: entry.layerOrder,
    seq: entry.seq,
    elements: entry.elements.map((el) => cloneConfig(el)),
    groupIds: entry.groupIds.slice(),
  }
}

function entrySummary(entry) {
  return {
    ownerId: entry.ownerId,
    layer: entry.layer,
    layerOrder: entry.layerOrder,
    seq: entry.seq,
    elementIds: entry.elements.map((el) => el.id),
    groupIds: entry.groupIds.slice(),
  }
}

export class GlassElementRegistry {
  #commit
  #schedule
  #entries = new Map()
  #nextSeq = 0
  #dirty = false
  #scheduled = false

  // Last successfully committed (valid) state. Used for change detection,
  // removedGroupIds and rollback when a commit fails.
  #appliedEntries = new Map()
  #appliedSignature = '[]'
  #appliedSceneSignature = '[]'
  #appliedElementIds = []
  #appliedGroupIds = []
  #appliedRevision = 0

  #mutationRevision = 0
  #lastFlush = null
  #counters = {
    registerCalls: 0,
    updateCalls: 0,
    unregisterCalls: 0,
    validationErrors: 0,
    flushes: 0,
    noopFlushes: 0,
    commitAttempts: 0,
    appliedFlushes: 0,
    skippedUnchanged: 0,
    blockedFlushes: 0,
    failedFlushes: 0,
    rollbacks: 0,
  }

  constructor(options = {}) {
    this.#commit = typeof options.commit === 'function' ? options.commit : null
    const scheduler = typeof options.schedule === 'function' ? options.schedule : null
    this.#schedule =
      scheduler ||
      ((fn) => {
        if (typeof queueMicrotask === 'function') queueMicrotask(fn)
        else Promise.resolve().then(fn)
      })
  }

  /**
   * Add a new owner. Duplicate ownerId or any validation/conflict error throws
   * and leaves all existing owners + applied state untouched.
   * layer is immutable for the lifetime of this registration.
   */
  register(ownerId, config) {
    this.#counters.registerCalls += 1
    try {
      assertOwnerId(ownerId)
      if (this.#entries.has(ownerId)) {
        throw registryError(`owner "${ownerId}" is already registered`)
      }
      if (!config || typeof config !== 'object' || Array.isArray(config)) {
        throw registryError('register(ownerId, { layer, elements, groupIds? }) requires a config object')
      }
      assertLayer(config.layer)
      const elements = validateAndCopyElements(config.elements)
      const derivedGroups = deriveGroupIds(elements)
      const groupIds = validateDeclaredGroupIds(config.groupIds, derivedGroups)
      this.#assertNoConflict(ownerId, elements, groupIds)

      const entry = {
        ownerId,
        layer: config.layer,
        layerOrder: GLASS_LAYER_ORDER[config.layer],
        seq: ++this.#nextSeq,
        elements,
        groupIds,
      }
      this.#entries.set(ownerId, entry)
      this.#markDirty()
      return entrySummary(entry)
    } catch (err) {
      this.#counters.validationErrors += 1
      throw err
    }
  }

  /**
   * Replace one owner's elements. layer and seq are NOT changed. groupIds are
   * re-derived from the new elements (dropped groups are removed on commit).
   * Any validation/conflict error throws atomically (previous entry kept).
   */
  update(ownerId, elements) {
    this.#counters.updateCalls += 1
    try {
      assertOwnerId(ownerId)
      const existing = this.#entries.get(ownerId)
      if (!existing) {
        throw registryError(`owner "${ownerId}" is not registered`)
      }
      const nextElements = validateAndCopyElements(elements)
      const derivedGroups = deriveGroupIds(nextElements)
      const groupIds = [...derivedGroups].sort()
      this.#assertNoConflict(ownerId, nextElements, groupIds)

      const entry = {
        ownerId,
        layer: existing.layer,
        layerOrder: existing.layerOrder,
        seq: existing.seq,
        elements: nextElements,
        groupIds,
      }
      this.#entries.set(ownerId, entry)
      this.#markDirty()
      return entrySummary(entry)
    } catch (err) {
      this.#counters.validationErrors += 1
      throw err
    }
  }

  /**
   * Remove an owner and all of its elements/groups. Idempotent: unknown
   * ownerId returns false without mutating anything or scheduling a flush.
   */
  unregister(ownerId) {
    this.#counters.unregisterCalls += 1
    try {
      assertOwnerId(ownerId)
    } catch (err) {
      this.#counters.validationErrors += 1
      throw err
    }
    if (!this.#entries.has(ownerId)) return false
    this.#entries.delete(ownerId)
    this.#markDirty()
    return true
  }

  /**
   * Merge / commit pending changes. Normally invoked by the microtask
   * scheduler; Host may also call it explicitly. Returns a plain result
   * object and never throws (commit exceptions become status='failed').
   */
  flush() {
    if (!this.#dirty) {
      this.#counters.noopFlushes += 1
      return { status: 'noop', applied: false, reason: 'no-dirty' }
    }

    const sorted = this.#sortedEntries()
    const elements = []
    const elementIds = []
    const groupSet = new Set()
    const sceneElements = []
    for (const entry of sorted) {
      for (const el of entry.elements) {
        elements.push(el)
        elementIds.push(el.id)
        if (entry.layer === 'scene') sceneElements.push(el)
      }
      for (const groupId of entry.groupIds) groupSet.add(groupId)
    }
    const groupIds = [...groupSet].sort()
    const removedGroupIds = this.#appliedGroupIds.filter((groupId) => !groupSet.has(groupId))
    const signature = canonicalize(elements)
    const sceneSignature = canonicalize(sceneElements)
    const changedOwners = this.#computeChangedOwners(sorted)
    const base = {
      revision: this.#mutationRevision,
      ownerCount: sorted.length,
      elementCount: elements.length,
      elementIds,
      groupIds,
      removedGroupIds,
      changedOwners,
      elementTableChanged: signature !== this.#appliedSignature,
      sceneChanged: sceneSignature !== this.#appliedSceneSignature,
    }
    this.#counters.flushes += 1

    // No effective change (e.g. update with identical elements): skip commit
    // so Renderer.setElements() is not called again.
    if (signature === this.#appliedSignature) {
      this.#dirty = false
      this.#counters.skippedUnchanged += 1
      this.#lastFlush = { status: 'unchanged', reason: 'unchanged', ...base }
      return { status: 'unchanged', applied: false, reason: 'unchanged', ...base }
    }

    if (!this.#commit) {
      this.#dirty = false
      this.#lastFlush = { status: 'dry-run', reason: 'no-commit', ...base }
      return { status: 'dry-run', applied: false, reason: 'no-commit', ...base }
    }

    this.#counters.commitAttempts += 1
    // Submit fresh copies: applied snapshot and Renderer hold separate values,
    // so neither caller mutation nor vendor writes can desynchronize them.
    const submittedElements = elements.map((el) => cloneConfig(el))
    const plan = {
      elements: submittedElements,
      elementIds: elementIds.slice(),
      groupIds: groupIds.slice(),
      removedGroupIds: removedGroupIds.slice(),
      changedOwners: changedOwners.slice(),
      sceneChanged: base.sceneChanged,
      revision: base.revision,
      ownerCount: base.ownerCount,
    }
    let commitResult
    try {
      commitResult = this.#commit(plan)
    } catch (err) {
      commitResult = { ok: false, error: err }
    }

    if (commitResult && commitResult.ok) {
      this.#dirty = false
      this.#counters.appliedFlushes += 1
      this.#appliedSignature = signature
      this.#appliedSceneSignature = sceneSignature
      this.#appliedElementIds = elementIds.slice()
      this.#appliedGroupIds = groupIds.slice()
      this.#appliedRevision = base.revision
      this.#appliedEntries = new Map(sorted.map((entry) => [entry.ownerId, cloneEntry(entry)]))
      this.#lastFlush = { status: 'applied', ...base }
      return { status: 'applied', applied: true, ...base }
    }

    if (commitResult && commitResult.blocked) {
      // Host renderer is unavailable (init failed / context lost / disposed).
      // Keep desired entries for diagnostics, but never mark them applied.
      this.#dirty = false
      this.#counters.blockedFlushes += 1
      const reason = commitResult.reason || 'renderer-unavailable'
      this.#lastFlush = { status: 'blocked', reason, ...base }
      return { status: 'blocked', applied: false, reason, ...base }
    }

    // Commit failed: restore the last valid registry state so registry and
    // Renderer both stay on the previous valid element table.
    this.#dirty = false
    this.#counters.failedFlushes += 1
    this.#counters.rollbacks += 1
    this.#restoreAppliedEntries()
    const message =
      commitResult && commitResult.error
        ? commitResult.error.message || String(commitResult.error)
        : 'commit failed'
    this.#lastFlush = { status: 'failed', reason: 'commit-failed', error: message, ...base }
    return { status: 'failed', applied: false, reason: 'commit-failed', error: message, ...base }
  }

  /** Plain-object snapshot for Host/Stage DEV diagnostics and tests. */
  getSnapshot() {
    const sorted = this.#sortedEntries()
    const appliedSorted = [...this.#appliedEntries.values()].sort(
      (a, b) => a.layerOrder - b.layerOrder || a.seq - b.seq,
    )
    return {
      layers: { ...GLASS_LAYER_ORDER },
      revision: this.#mutationRevision,
      appliedRevision: this.#appliedRevision,
      dirty: this.#dirty,
      scheduled: this.#scheduled,
      owners: sorted.map(entrySummary),
      elementIds: sorted.flatMap((entry) => entry.elements.map((el) => el.id)),
      groupIds: [...new Set(sorted.flatMap((entry) => entry.groupIds))].sort(),
      appliedOwnerIds: appliedSorted.map((entry) => entry.ownerId),
      appliedElementIds: this.#appliedElementIds.slice(),
      appliedGroupIds: this.#appliedGroupIds.slice(),
      counters: { ...this.#counters },
      lastFlush: this.#lastFlush ? { ...this.#lastFlush } : null,
    }
  }

  #markDirty() {
    this.#mutationRevision += 1
    this.#dirty = true
    this.#scheduleFlush()
  }

  #scheduleFlush() {
    if (!this.#commit || this.#scheduled) return
    this.#scheduled = true
    this.#schedule(() => {
      this.#scheduled = false
      this.flush()
    })
  }

  #sortedEntries() {
    return [...this.#entries.values()].sort(
      (a, b) => a.layerOrder - b.layerOrder || a.seq - b.seq,
    )
  }

  #assertNoConflict(ownerId, elements, groupIds) {
    for (const [otherId, other] of this.#entries) {
      if (otherId === ownerId) continue
      const otherElementIds = new Set(other.elements.map((el) => el.id))
      for (const el of elements) {
        if (otherElementIds.has(el.id)) {
          throw registryError(
            `element id "${el.id}" is already owned by owner "${otherId}"`,
          )
        }
      }
      for (const groupId of groupIds) {
        if (other.groupIds.includes(groupId)) {
          throw registryError(
            `groupId "${groupId}" is already owned by owner "${otherId}"`,
          )
        }
      }
    }
  }

  #computeChangedOwners(sorted) {
    const nextMap = new Map(sorted.map((entry) => [entry.ownerId, entry]))
    const changed = []
    for (const [ownerId, prev] of this.#appliedEntries) {
      const next = nextMap.get(ownerId)
      if (!next) {
        changed.push(ownerId)
        continue
      }
      const sameGroups =
        prev.groupIds.length === next.groupIds.length &&
        prev.groupIds.every((groupId, i) => groupId === next.groupIds[i])
      if (
        prev.layer !== next.layer ||
        prev.seq !== next.seq ||
        !sameGroups ||
        canonicalize(prev.elements) !== canonicalize(next.elements)
      ) {
        changed.push(ownerId)
      }
    }
    for (const ownerId of nextMap.keys()) {
      if (!this.#appliedEntries.has(ownerId)) changed.push(ownerId)
    }
    return changed.sort()
  }

  #restoreAppliedEntries() {
    const restored = new Map()
    for (const [ownerId, entry] of this.#appliedEntries) {
      restored.set(ownerId, cloneEntry(entry))
    }
    this.#entries = restored
  }
}
