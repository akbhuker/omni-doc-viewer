import { pageRectToCss, type PageSize, type Rotation } from './model'
import type { Annotation } from './types'

/** Same strength as the on-screen fills (`.odv-annot-fills`). */
export const FILL_OPACITY = 0.5

/**
 * Paint the highlights of one page onto a canvas that shows the page at `scale` px per point, turned by
 * `rotation`: the printed copy of what the overlay draws on screen. Returns how many rectangles were painted.
 */
export function paintHighlights(
  ctx: CanvasRenderingContext2D,
  annotations: readonly Annotation[],
  size: PageSize,
  rotation: Rotation,
  scale: number,
): number {
  let n = 0
  ctx.save()
  ctx.globalCompositeOperation = 'multiply'
  ctx.globalAlpha = FILL_OPACITY
  for (const a of annotations) {
    if (a.type !== 'highlight') continue
    ctx.fillStyle = a.color
    for (const r of a.rects) {
      const c = pageRectToCss(r, size, rotation, scale)
      ctx.fillRect(c.x, c.y, c.w, c.h)
      n++
    }
  }
  ctx.restore()
  return n
}
