// Extracted from upstream catalog/helpers-drag.ts (see VENDOR.md).
// Vue owns route synchronization, so no React ref type or global drag groups.
import type { LiquidGlassRenderer } from './renderer/index'

export function makeTabDragInteractions(
  groupId: string,
  tabWidth: number,
  tabsCount: number,
  onSelect: (i: number) => void,
  rendererRef: { current: LiquidGlassRenderer }
) {
  // The Host retains this interaction for one pointer gesture, including layout updates.
  const ds = { fraction: 0, x: 0, didDrag: false }

  return {
    onTap: () => {
      // Tab taps handled by tab-text interactions, not here.
    },
    onDragStart: (pos: { x: number }) => {
      const r = rendererRef?.current
      if (!r) return
      // Use TARGET index (not animated) — faithful to original's targetValue.
      ds.fraction = r.getTabTarget(groupId)
      ds.x = pos.x
      ds.didDrag = false
      r.beginTabDrag(groupId, ds.fraction, tabsCount)
    },
    onDrag: (pos: { x: number }) => {
      const r = rendererRef?.current
      if (!r) return
      if (Math.abs(pos.x - ds.x) > 3) ds.didDrag = true
      // Relative drag: indicator follows finger delta from drag start.
      // startTabIndex + (currentX - startX) / tabWidth, clamped to [0, count-1].
      r.dragTab(groupId, ds.fraction, pos.x, ds.x, tabWidth, tabsCount)
    },
    onDragEnd: () => {
      const r = rendererRef?.current
      if (!r) return
      // endTabDrag snaps to nearest integer, sets targetFraction, returns index.
      const finalIndex = r.endTabDrag(groupId, tabsCount)
      // Call onSelect AFTER endTabDrag (so targetFraction is already set).
      if (ds.didDrag) {
        onSelect(finalIndex)
      }
    },
  }
}
