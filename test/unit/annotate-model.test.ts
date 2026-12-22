import { describe, it, expect } from 'vitest'
import {
  ANNOTATION_LIMITS,
  DEFAULT_ANNOTATION_COLOR,
  cssPointToPage,
  cssRectToPage,
  displaySize,
  fractionRectToPage,
  pageRectToCss,
  parseAnnotation,
  parseAnnotationList,
  parseAnnotationsLoose,
  invalidWarning,
  rectContains,
  rectFromDisplay,
  rectToDisplay,
  rectToFractions,
  type Rotation,
} from '../../src/core/annotate/model'
import { createAnnotationStore } from '../../src/core/annotate/store'

const valid = {
  id: 'a1',
  type: 'highlight',
  page: 2,
  rects: [{ x: 10, y: 20, w: 100, h: 12 }],
  color: '#ffeb3b',
  comment: 'hello',
  quote: 'some text',
  author: 'Ann',
  createdAt: 1000,
  updatedAt: 2000,
}

describe('parseAnnotation', () => {
  it('accepts a complete annotation and copies only the known fields', () => {
    const r = parseAnnotation({ ...valid, evil: '<img src=x onerror=alert(1)>', __proto__: { polluted: true } })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.value).toEqual(valid)
    expect('evil' in r.value).toBe(false)
    expect(r.value.rects[0]).not.toBe(valid.rects[0])
  })

  it('fills the default colour and timestamps', () => {
    const r = parseAnnotation({ id: 'x', type: 'note', page: 1, rects: [{ x: 1, y: 2, w: 0, h: 0 }] })
    expect(r.ok && r.value.color).toBe(DEFAULT_ANNOTATION_COLOR)
    expect(r.ok && r.value.createdAt).toBe(0)
    expect(r.ok && r.value.updatedAt).toBe(0)
  })

  it.each([
    ['null', null],
    ['an array', []],
    ['a string', 'x'],
    ['no id', { ...valid, id: undefined }],
    ['an empty id', { ...valid, id: '' }],
    ['a long id', { ...valid, id: 'x'.repeat(129) }],
    ['a numeric id', { ...valid, id: 5 }],
    ['an unknown type', { ...valid, type: 'ink' }],
    ['page 0', { ...valid, page: 0 }],
    ['a fractional page', { ...valid, page: 1.5 }],
    ['a string page', { ...valid, page: '1' }],
    ['no rects', { ...valid, rects: [] }],
    ['rects that are not an array', { ...valid, rects: {} }],
    ['too many rects', { ...valid, rects: Array.from({ length: ANNOTATION_LIMITS.maxRects + 1 }, () => ({ x: 0, y: 0, w: 1, h: 1 })) }],
    ['a NaN coordinate', { ...valid, rects: [{ x: NaN, y: 0, w: 1, h: 1 }] }],
    ['an infinite coordinate', { ...valid, rects: [{ x: 0, y: 0, w: Infinity, h: 1 }] }],
    ['a huge coordinate', { ...valid, rects: [{ x: 1e9, y: 0, w: 1, h: 1 }] }],
    ['a string coordinate', { ...valid, rects: [{ x: '1', y: 0, w: 1, h: 1 }] }],
    ['a negative size', { ...valid, rects: [{ x: 0, y: 0, w: -1, h: 1 }] }],
    ['a highlight without area', { ...valid, rects: [{ x: 0, y: 0, w: 0, h: 5 }] }],
    ['a note with two rects', { ...valid, type: 'note', rects: [{ x: 0, y: 0, w: 0, h: 0 }, { x: 1, y: 1, w: 0, h: 0 }] }],
    ['a css colour name', { ...valid, color: 'red' }],
    ['a colour that is a url', { ...valid, color: 'url(javascript:alert(1))' }],
    ['a colour with a style injection', { ...valid, color: '#fff;background:url(x)' }],
    ['a comment that is too long', { ...valid, comment: 'x'.repeat(ANNOTATION_LIMITS.maxComment + 1) }],
    ['a comment that is not a string', { ...valid, comment: { html: '<b>' } }],
    ['a quote that is too long', { ...valid, quote: 'x'.repeat(ANNOTATION_LIMITS.maxQuote + 1) }],
    ['an author that is too long', { ...valid, author: 'x'.repeat(ANNOTATION_LIMITS.maxAuthor + 1) }],
    ['a negative timestamp', { ...valid, createdAt: -1 }],
    ['a NaN timestamp', { ...valid, updatedAt: NaN }],
    ['an ISO date string', { ...valid, createdAt: '2020-01-01' }],
  ])('refuses %s', (_name, input) => {
    expect(parseAnnotation(input).ok).toBe(false)
  })

  it('refuses a page beyond the page count', () => {
    expect(parseAnnotation(valid, { pageCount: 1 }).ok).toBe(false)
    expect(parseAnnotation(valid, { pageCount: 2 }).ok).toBe(true)
  })

  it('keeps comment text exactly as given (it is text, never markup)', () => {
    const html = '<img src=x onerror=alert(1)>'
    const r = parseAnnotation({ ...valid, comment: html, author: html })
    expect(r.ok && r.value.comment).toBe(html)
    expect(r.ok && r.value.author).toBe(html)
  })
})

describe('parseAnnotationList', () => {
  it('skips invalid and duplicate entries and says why', () => {
    const out = parseAnnotationList([valid, { ...valid }, { nope: true }, { ...valid, id: 'b' }])
    expect(out.annotations.map((a) => a.id)).toEqual(['a1', 'b'])
    expect(out.skipped).toBe(2)
    expect(out.reasons.some((r) => r.includes('duplicate'))).toBe(true)
  })

  it('throws when it is not an array', () => {
    expect(() => parseAnnotationList({})).toThrow(TypeError)
    expect(() => parseAnnotationList('x')).toThrow(TypeError)
  })

  it('caps the number of annotations', () => {
    const many = Array.from({ length: ANNOTATION_LIMITS.maxAnnotations + 3 }, (_, i) => ({ ...valid, id: `id${i}` }))
    const out = parseAnnotationList(many)
    expect(out.annotations).toHaveLength(ANNOTATION_LIMITS.maxAnnotations)
    expect(out.skipped).toBe(3)
  })
})

describe('geometry', () => {
  const size = { width: 600, height: 800 }
  const rect = { x: 50, y: 100, w: 200, h: 20 }
  const rotations: Rotation[] = [0, 90, 180, 270]
  const zooms = [0.5, 1, 1.5, 2, 4]

  it('swaps the page size for the quarter turns', () => {
    expect(displaySize(size, 0)).toEqual(size)
    expect(displaySize(size, 90)).toEqual({ width: 800, height: 600 })
    expect(displaySize(size, 180)).toEqual(size)
    expect(displaySize(size, 270)).toEqual({ width: 800, height: 600 })
  })

  it('maps a rectangle to the turned page (known values)', () => {
    expect(rectToDisplay(rect, size, 0)).toEqual(rect)
    // 90 clockwise: the top-left corner goes to the top-right; x' = H - y - h, y' = x.
    expect(rectToDisplay(rect, size, 90)).toEqual({ x: 800 - 100 - 20, y: 50, w: 20, h: 200 })
    expect(rectToDisplay(rect, size, 180)).toEqual({ x: 600 - 50 - 200, y: 800 - 100 - 20, w: 200, h: 20 })
    expect(rectToDisplay(rect, size, 270)).toEqual({ x: 100, y: 600 - 50 - 200, w: 20, h: 200 })
  })

  it.each(rotations)('round-trips at rotation %i', (rot) => {
    const d = rectToDisplay(rect, size, rot)
    expect(rectFromDisplay(d, size, rot)).toEqual(rect)
  })

  it.each(rotations)('keeps the rectangle inside the displayed page at rotation %i', (rot) => {
    const d = rectToDisplay(rect, size, rot)
    const s = displaySize(size, rot)
    expect(d.x).toBeGreaterThanOrEqual(0)
    expect(d.y).toBeGreaterThanOrEqual(0)
    expect(d.x + d.w).toBeLessThanOrEqual(s.width)
    expect(d.y + d.h).toBeLessThanOrEqual(s.height)
  })

  it('agrees with a physical quarter turn of the page corners', () => {
    // A 1x1 rectangle on each corner of the unrotated page lands on the matching corner after the turn.
    const tl = { x: 0, y: 0, w: 1, h: 1 }
    expect(rectToDisplay(tl, size, 90)).toMatchObject({ x: 799, y: 0 }) // top-left -> top-right
    expect(rectToDisplay(tl, size, 180)).toMatchObject({ x: 599, y: 799 }) // -> bottom-right
    expect(rectToDisplay(tl, size, 270)).toMatchObject({ x: 0, y: 599 }) // -> bottom-left
  })

  it.each(rotations.flatMap((r) => zooms.map((z) => [r, z] as const)))('css px round-trip at rotation %i, zoom %f', (rot, zoom) => {
    const scale = 1.5 * zoom // css px per point
    const css = pageRectToCss(rect, size, rot, scale)
    const s = displaySize(size, rot)
    expect(css.x + css.w).toBeLessThanOrEqual(s.width * scale + 1e-9)
    const back = cssRectToPage(css, size, rot, scale)
    for (const k of ['x', 'y', 'w', 'h'] as const) expect(back[k]).toBeCloseTo(rect[k], 9)
    const p = cssPointToPage({ x: css.x, y: css.y }, size, rot, scale)
    // The css top-left of the displayed rect is some corner of the page rect.
    const corners = [
      { x: rect.x, y: rect.y },
      { x: rect.x + rect.w, y: rect.y },
      { x: rect.x, y: rect.y + rect.h },
      { x: rect.x + rect.w, y: rect.y + rect.h },
    ]
    expect(corners.some((c) => Math.abs(c.x - p.x) < 1e-6 && Math.abs(c.y - p.y) < 1e-6)).toBe(true)
  })

  it('fractions do not depend on the zoom and stay within 0..1', () => {
    for (const rot of rotations) {
      const f = rectToFractions(rect, size, rot)
      for (const v of [f.x, f.y, f.x + f.w, f.y + f.h]) {
        expect(v).toBeGreaterThanOrEqual(0)
        expect(v).toBeLessThanOrEqual(1)
      }
      const scale = 2.5
      const css = pageRectToCss(rect, size, rot, scale)
      const s = displaySize(size, rot)
      expect(css.x / (s.width * scale)).toBeCloseTo(f.x, 12)
      expect(css.h / (s.height * scale)).toBeCloseTo(f.h, 12)
    }
  })

  it('turns selection fractions of the unrotated page into points', () => {
    expect(fractionRectToPage({ x: 0.5, y: 0.25, width: 0.1, height: 0.05 }, size)).toEqual({ x: 300, y: 200, w: 60, h: 40 })
  })

  it('tests containment, edges included', () => {
    expect(rectContains(rect, { x: 50, y: 100 })).toBe(true)
    expect(rectContains(rect, { x: 250, y: 120 })).toBe(true)
    expect(rectContains(rect, { x: 251, y: 120 })).toBe(false)
  })
})

describe('annotation store', () => {
  const rects = [{ x: 1, y: 2, w: 30, h: 10 }]
  it('adds with defaults, updates, removes and emits', () => {
    let t = 100
    const store = createAnnotationStore({ pageCount: 3, options: { author: 'Ann', color: '#112233' }, now: () => t })
    const events: string[] = []
    store.subscribe((e) => events.push(e.kind))
    const a = store.add({ type: 'highlight', page: 1, rects })
    expect(a).toMatchObject({ color: '#112233', author: 'Ann', createdAt: 100, updatedAt: 100, type: 'highlight' })
    expect(a.id).toBeTruthy()
    t = 200
    const u = store.update(a.id, { comment: 'hi', id: 'ignored' } as never)
    expect(u).toMatchObject({ id: a.id, comment: 'hi', createdAt: 100, updatedAt: 200 })
    expect(store.update(a.id, { comment: '' })?.comment).toBeUndefined()
    expect(store.update('nope', { comment: 'x' })).toBeNull()
    expect(store.remove(a.id)).toBe(true)
    expect(store.remove(a.id)).toBe(false)
    expect(events).toEqual(['add', 'update', 'update', 'remove'])
  })

  it('returns copies', () => {
    const store = createAnnotationStore()
    const a = store.add({ type: 'highlight', page: 1, rects })
    a.rects[0]!.x = 999
    store.list()[0]!.rects[0]!.y = 999
    expect(store.get(a.id)!.rects[0]).toEqual(rects[0])
  })

  it('throws a TypeError for an invalid add or patch, and keeps the list', () => {
    const store = createAnnotationStore({ pageCount: 2 })
    expect(() => store.add({ type: 'highlight', page: 3, rects })).toThrow(TypeError)
    expect(() => store.add({ type: 'highlight', page: 1, rects: [] })).toThrow(TypeError)
    expect(() => store.add({ type: 'highlight', page: 1, rects, color: 'red' })).toThrow(TypeError)
    const a = store.add({ type: 'highlight', page: 1, rects })
    expect(() => store.add({ id: a.id, type: 'highlight', page: 1, rects })).toThrow(/already used/)
    expect(() => store.update(a.id, { rects: [{ x: NaN, y: 0, w: 1, h: 1 }] })).toThrow(TypeError)
    expect(store.list()).toHaveLength(1)
  })

  it('set() loads valid entries, reports the rest and replaces the list', () => {
    const store = createAnnotationStore({ pageCount: 5 })
    store.add({ type: 'highlight', page: 1, rects })
    const reasons: string[] = []
    const out = store.set([valid, { junk: 1 }], reasons)
    expect(out).toEqual({ loaded: 1, skipped: 1 })
    expect(reasons).toHaveLength(1)
    expect(store.list().map((a) => a.id)).toEqual(['a1'])
    expect(() => store.set('nope')).toThrow(TypeError)
  })

  it('lists the annotations of one page', () => {
    const store = createAnnotationStore()
    store.add({ type: 'highlight', page: 1, rects })
    const b = store.add({ type: 'highlight', page: 2, rects })
    expect(store.onPage(2).map((a) => a.id)).toEqual([b.id])
    expect(store.onPage(3)).toEqual([])
  })

  it('falls back to the default colour when the configured one is invalid', () => {
    const store = createAnnotationStore({ options: { color: 'red' } })
    expect(store.add({ type: 'highlight', page: 1, rects }).color).toBe(DEFAULT_ANNOTATION_COLOR)
  })
})

describe('limits across the document', () => {
  const nRects = (n: number) => Array.from({ length: n }, (_, i) => ({ x: i, y: 0, w: 1, h: 1 }))

  it('caps the rectangles of the whole list, skipping what would pass it', () => {
    const list = Array.from({ length: 50 }, (_, i) => ({ ...valid, id: `id${i}`, rects: nRects(500) }))
    const out = parseAnnotationList(list)
    expect(out.annotations).toHaveLength(ANNOTATION_LIMITS.maxTotalRects / 500)
    expect(out.skipped).toBe(10)
    expect(out.reasons[0]).toContain('too many rectangles')
  })

  it('the store refuses an add or a patch that passes the cap, and says whether a batch would fit', () => {
    const store = createAnnotationStore()
    store.set(Array.from({ length: 39 }, (_, i) => ({ ...valid, id: `id${i}`, rects: nRects(500) })))
    store.add({ type: 'highlight', page: 1, rects: nRects(499) })
    expect(store.canAdd([1])).toBe(true)
    expect(store.canAdd([1, 1])).toBe(false)
    expect(() => store.add({ type: 'highlight', page: 1, rects: nRects(2) })).toThrow(RangeError)
    expect(() => store.update('id0', { rects: nRects(500).concat(nRects(1)) })).toThrow(/at most 500|rects/)
  })

  it('a patch that changes nothing is not an update', () => {
    const store = createAnnotationStore({ now: () => 5000 })
    store.set([valid])
    const events: string[] = []
    store.subscribe((e) => events.push(e.kind))
    expect(store.update('a1', { comment: 'hello' })!.updatedAt).toBe(2000)
    expect(events).toEqual([])
    expect(store.update('a1', { comment: 'other' })!.updatedAt).toBe(5000)
    expect(events).toEqual(['update'])
  })

  it('reports which pages a replaced list changed', () => {
    const store = createAnnotationStore()
    store.set([valid, { ...valid, id: 'b', page: 3 }])
    let pages: number[] = []
    store.subscribe((e) => {
      if (e.kind === 'set') pages = e.pages
    })
    store.set([valid, { ...valid, id: 'b', page: 3, comment: 'changed' }])
    expect(pages).toEqual([3])
    store.set([])
    expect(pages.sort()).toEqual([2, 3])
  })

  it('loads a value that is not a list as one refused entry instead of throwing', () => {
    expect(parseAnnotationsLoose(undefined)).toEqual({ annotations: [], skipped: 0, reasons: [] })
    const out = parseAnnotationsLoose({ not: 'a list' })
    expect(out.annotations).toEqual([])
    expect(out.skipped).toBe(1)
    expect(invalidWarning(out.skipped, out.reasons)).toMatchObject({ code: 'annotations/invalid' })
    expect(invalidWarning(0, [])).toBeNull()
  })
})
