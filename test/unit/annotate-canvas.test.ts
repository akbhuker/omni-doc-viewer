import { describe, it, expect } from 'vitest'
import { paintHighlights, FILL_OPACITY } from '../../src/core/annotate/canvas'
import type { Annotation } from '../../src/core/annotate/types'

function fakeCtx() {
  const calls: Array<[string, ...unknown[]]> = []
  const ctx = {
    globalCompositeOperation: 'source-over',
    globalAlpha: 1,
    fillStyle: '',
    save: () => calls.push(['save']),
    restore: () => calls.push(['restore']),
    fillRect: (...a: unknown[]) => calls.push(['fillRect', ctx.fillStyle, ctx.globalCompositeOperation, ctx.globalAlpha, ...a]),
  }
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls }
}

const base = { color: '#ff0000', createdAt: 1, updatedAt: 1, page: 1 }
const hl: Annotation = { ...base, id: 'h', type: 'highlight', rects: [{ x: 10, y: 20, w: 100, h: 12 }, { x: 10, y: 40, w: 50, h: 12 }] }
const note: Annotation = { ...base, id: 'n', type: 'note', rects: [{ x: 5, y: 5, w: 0, h: 0 }] }

describe('paintHighlights', () => {
  it('multiplies every highlight rect, scaled to the canvas, and skips notes', () => {
    const { ctx, calls } = fakeCtx()
    expect(paintHighlights(ctx, [hl, note], { width: 600, height: 800 }, 0, 2)).toBe(2)
    expect(calls[0]).toEqual(['save'])
    expect(calls[1]).toEqual(['fillRect', '#ff0000', 'multiply', FILL_OPACITY, 20, 40, 200, 24])
    expect(calls[2]).toEqual(['fillRect', '#ff0000', 'multiply', FILL_OPACITY, 20, 80, 100, 24])
    expect(calls.at(-1)).toEqual(['restore'])
  })

  it('turns the rectangles with the page', () => {
    const { ctx, calls } = fakeCtx()
    paintHighlights(ctx, [hl], { width: 600, height: 800 }, 90, 1)
    // 90 clockwise: x' = H - y - h = 768, y' = x = 10, w' = h = 12, h' = w = 100.
    expect(calls[1]!.slice(4)).toEqual([768, 10, 12, 100])
  })

  it('paints nothing for an empty list', () => {
    const { ctx, calls } = fakeCtx()
    expect(paintHighlights(ctx, [], { width: 1, height: 1 }, 0, 1)).toBe(0)
    expect(calls.filter((c) => c[0] === 'fillRect')).toHaveLength(0)
  })
})
