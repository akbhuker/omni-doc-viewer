/**
 * Annotations (highlights and notes) over real pdf.js pages: creating from a selection, the overlay lining up
 * with the text layer (zoom, rotation), surviving virtualization, the API, read only, hostile comment text,
 * the watermark staying on top, and printing.
 */
import { describe, it, expect, afterEach } from 'vitest'
import { createViewer } from '../../src/core'
import type { Annotation, AnnotateOptions, ViewerController } from '../../src/core'
import sampleUrl from '../../demo/public/samples/sample.pdf?url'
import manyUrl from '../fixtures/generated/many-pages.pdf?url'
import rotatedUrl from '../fixtures/generated/rotated-pages.pdf?url'

let viewer: ViewerController | undefined
let root: HTMLDivElement | undefined
afterEach(() => {
  document.getSelection()?.removeAllRanges()
  viewer?.destroy()
  viewer = undefined
  root?.remove()
  root = undefined
  document.querySelectorAll('iframe, .odv-annot-menu, .odv-annot-pop').forEach((f) => f.remove())
  delete (window as any).__odvXss
})

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function until(cond: () => boolean, what = 'condition', timeout = 15_000): Promise<void> {
  const start = performance.now()
  while (!cond()) {
    if (performance.now() - start > timeout) throw new Error(`timeout waiting for ${what}`)
    await sleep(40)
  }
}

interface Opened {
  v: ViewerController
  host: HTMLElement
  stage: HTMLElement
  page: HTMLElement
  changes: Array<{ list: Annotation[]; type: string; source: string }>
  warnings: string[]
}

async function open(
  url: string,
  annotate: AnnotateOptions = { enabled: true },
  extra: Partial<Parameters<typeof createViewer>[0]> = {},
): Promise<Opened> {
  root = document.createElement('div')
  root.innerHTML = '<div id="stage" style="width:900px;height:700px;overflow:auto;scroll-behavior:auto"><div id="host"></div></div>'
  document.body.appendChild(root)
  const host = root.querySelector<HTMLElement>('#host')!
  const stage = root.querySelector<HTMLElement>('#stage')!
  const changes: Opened['changes'] = []
  const warnings: string[] = []
  viewer = createViewer({
    host,
    scrollElement: stage,
    pagination: true,
    initialViewMode: 'continuous',
    annotate,
    onAnnotationsChange: (list, c) => changes.push({ list, type: c.type, source: c.source }),
    onWarning: (w) => warnings.push(w.code),
    ...extra,
  })
  await viewer.load(url)
  await until(() => host.querySelectorAll('.textLayer span').length > 0, 'text layer')
  return { v: viewer, host, stage, page: host.querySelector<HTMLElement>('.odv-pdf-page')!, changes, warnings }
}

function selectNode(node: Node): void {
  const r = document.createRange()
  r.selectNodeContents(node)
  const sel = document.getSelection()!
  sel.removeAllRanges()
  sel.addRange(r)
}

const spanOf = (host: HTMLElement, text: string): HTMLElement =>
  Array.from(host.querySelectorAll<HTMLElement>('.textLayer span')).find((s) => s.textContent?.includes(text))!

const menu = (): HTMLElement | null => document.querySelector('.odv-annot-menu')
const dialog = (): HTMLElement | null => document.querySelector('.odv-annot-pop')
const buttonNamed = (root: ParentNode, name: string): HTMLButtonElement =>
  Array.from(root.querySelectorAll('button')).find((b) => b.textContent === name) as HTMLButtonElement

/** Select the first span's text and wait for the menu. */
async function selectFirst(host: HTMLElement): Promise<HTMLElement> {
  const span = host.querySelector<HTMLElement>('.textLayer span')!
  selectNode(span)
  await until(() => !!menu(), 'the annotate menu')
  return span
}

/** Rotate and wait until the page was rebuilt (a new text layer and annotation layer). */
async function rotateTo(v: ViewerController, host: HTMLElement, deg: 0 | 90 | 180 | 270): Promise<void> {
  const old = host.querySelector('.odv-annot-layer')
  v.setRotation(deg)
  await until(() => !!host.querySelector('.textLayer span') && host.querySelector('.odv-annot-layer') !== old, `rotation ${deg}`)
  await sleep(150)
}

async function zoomTo(v: ViewerController, host: HTMLElement, zoom: number): Promise<void> {
  const old = host.querySelector('.odv-annot-layer')
  v.setZoom(zoom)
  await until(() => host.querySelector('.odv-annot-layer') !== old && !!host.querySelector('.textLayer span'), `zoom ${zoom}`)
  await sleep(300)
}

/**
 * The overlay rect and the text span must agree along the line (both ends) and on the centre line across it.
 * (Across the line the rect is the text's own box, a font-dependent fraction of an em taller than the span.)
 */
function expectAligned(rect: DOMRect, span: DOMRect, tol: number, what: string, vertical = false): void {
  const [a0, a1, ac] = vertical ? [rect.top, rect.bottom, rect.left + rect.width / 2] : [rect.left, rect.right, rect.top + rect.height / 2]
  const [b0, b1, bc] = vertical ? [span.top, span.bottom, span.left + span.width / 2] : [span.left, span.right, span.top + span.height / 2]
  expect(Math.abs(a0 - b0), `${what}: start`).toBeLessThanOrEqual(tol)
  expect(Math.abs(a1 - b1), `${what}: end`).toBeLessThanOrEqual(tol)
  expect(Math.abs(ac - bc), `${what}: centre line`).toBeLessThanOrEqual(tol)
}

/** The overlay rects of a page covering a span's line: with one selected span, exactly one rect. */
const fills = (host: HTMLElement): HTMLElement[] => Array.from(host.querySelectorAll<HTMLElement>('.odv-annot-rect'))

describe('annotations: creating', () => {
  it('selecting text shows the menu; Highlight adds a highlight that lines up with the text at 100%, 200% and rotated', async () => {
    const { v, host, changes } = await open(sampleUrl)
    expect(menu()).toBeNull()
    const span = await selectFirst(host)
    expect(menu()!.getAttribute('role')).toBe('toolbar')
    expect(Array.from(menu()!.querySelectorAll('button')).map((b) => b.textContent)).toEqual(['Highlight', 'Comment'])
    buttonNamed(menu()!, 'Highlight').click()

    expect(menu()).toBeNull()
    expect(document.getSelection()!.isCollapsed).toBe(true)
    const [a] = v.getAnnotations()
    expect(a).toMatchObject({ type: 'highlight', page: 1, quote: 'omni-doc-viewer' })
    expect(a!.rects.length).toBe(1)
    expect(a!.rects[0]!.w).toBeGreaterThan(20)
    expect(changes.map((c) => `${c.type}:${c.source}`)).toEqual(['add:user'])

    expect(fills(host)).toHaveLength(1)
    expectAligned(fills(host)[0]!.getBoundingClientRect(), span.getBoundingClientRect(), 2, '100%')

    await zoomTo(v, host, 2)
    expect(fills(host)).toHaveLength(1)
    expectAligned(fills(host)[0]!.getBoundingClientRect(), spanOf(host, 'omni-doc-viewer').getBoundingClientRect(), 2, '200%')

    await zoomTo(v, host, 1)
    for (const deg of [90, 180, 270] as const) {
      await rotateTo(v, host, deg)
      expect(fills(host)).toHaveLength(1)
      expectAligned(fills(host)[0]!.getBoundingClientRect(), spanOf(host, 'omni-doc-viewer').getBoundingClientRect(), 2, `${deg} deg`, deg % 180 !== 0)
    }
    // The stored rectangle never changed: it is on the unrotated page.
    expect(v.getAnnotations()[0]!.rects).toEqual(a!.rects)
  }, 90_000)

  it('lines up on a page that has its own /Rotate (page 2 is turned 90 degrees in the file), also with the view turned', async () => {
    const { v, host } = await open(rotatedUrl)
    const page2 = host.querySelectorAll<HTMLElement>('.odv-pdf-page')[1]!
    page2.scrollIntoView()
    await until(() => !!page2.querySelector('.textLayer span'), 'the text of page 2')
    const spanNow = () => page2.querySelector<HTMLElement>('.textLayer span')!
    selectNode(spanNow())
    await until(() => !!menu(), 'the annotate menu')
    buttonNamed(menu()!, 'Highlight').click()
    const [a] = v.getAnnotations()
    expect(a).toMatchObject({ type: 'highlight', page: 2 })
    const rects = () => Array.from(page2.querySelectorAll<HTMLElement>('.odv-annot-rect'))
    expect(rects()).toHaveLength(1)
    // The file turns the page 90 degrees, so its text runs down the screen.
    expectAligned(rects()[0]!.getBoundingClientRect(), spanNow().getBoundingClientRect(), 2, '/Rotate 90', true)
    for (const deg of [90, 180] as const) {
      await rotateTo(v, host, deg)
      await until(() => !!page2.querySelector('.textLayer span') && rects().length === 1, `page 2 at ${deg}`)
      // Own /Rotate 90 + the view's turn: 180 and 270 degrees.
      expectAligned(rects()[0]!.getBoundingClientRect(), spanNow().getBoundingClientRect(), 2, `view ${deg}`, (90 + deg) % 180 !== 0)
    }
    expect(v.getAnnotations()[0]!.rects).toEqual(a!.rects) // stored before any rotation, unchanged
  }, 90_000)

  it('a selection that spans several lines gives one rect per line, all lined up', async () => {
    const { v, host } = await open(sampleUrl)
    const spans = Array.from(host.querySelectorAll<HTMLElement>('.textLayer span')).filter((s) => s.textContent!.trim())
    expect(spans.length).toBeGreaterThanOrEqual(3)
    const r = document.createRange()
    r.setStartBefore(spans[0]!)
    r.setEndAfter(spans[2]!)
    document.getSelection()!.removeAllRanges()
    document.getSelection()!.addRange(r)
    await until(() => !!menu(), 'the annotate menu')
    buttonNamed(menu()!, 'Highlight').click()
    const a = v.getAnnotations()[0]!
    expect(a.rects.length).toBeGreaterThanOrEqual(2)
    const drawn = fills(host).map((f) => f.getBoundingClientRect())
    expect(drawn).toHaveLength(a.rects.length)
    // Every selected span is covered horizontally and vertically by one of the rects (within 2 px).
    for (const s of spans.slice(0, 3)) {
      const sb = s.getBoundingClientRect()
      const cover = drawn.find((d) => Math.abs(d.top + d.height / 2 - (sb.top + sb.height / 2)) <= 2 && sb.left >= d.left - 2 && sb.right <= d.right + 2)
      expect(cover, `span "${s.textContent}" is covered`).toBeTruthy()
    }
  })

  it('Comment opens an accessible text box; Enter saves, focus returns to the page', async () => {
    const { v, host, page } = await open(sampleUrl)
    await selectFirst(host)
    buttonNamed(menu()!, 'Comment').click()
    const d = dialog()!
    expect(d.getAttribute('role')).toBe('dialog')
    const area = d.querySelector('textarea')!
    expect(document.activeElement).toBe(area)
    expect(d.querySelector('label')!.htmlFor).toBe(area.id)
    expect(v.getAnnotations()).toHaveLength(0) // nothing is created until it is saved
    area.value = 'worth a second look'
    area.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    expect(dialog()).toBeNull()
    expect(v.getAnnotations()[0]).toMatchObject({ type: 'highlight', comment: 'worth a second look', quote: 'omni-doc-viewer' })
    expect(page.contains(document.activeElement)).toBe(true)
    expect(document.activeElement!.getAttribute('aria-label')).toContain('with comment')
  })

  it('Escape cancels the comment box and returns focus to the page', async () => {
    const { v, host, page } = await open(sampleUrl)
    await selectFirst(host)
    buttonNamed(menu()!, 'Comment').click()
    dialog()!.querySelector('textarea')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    expect(dialog()).toBeNull()
    expect(v.getAnnotations()).toHaveLength(0)
    expect(page.contains(document.activeElement)).toBe(true)
  })

  it('Alt+Shift+H highlights the selection from the keyboard', async () => {
    const { v, host } = await open(sampleUrl)
    await selectFirst(host)
    document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyH', key: 'H', altKey: true, shiftKey: true, bubbles: true, cancelable: true }))
    expect(v.getAnnotations()).toHaveLength(1)
  })

  it('the keyboard shortcuts are ignored while focus is in another control of the application', async () => {
    const { v, host } = await open(sampleUrl)
    const other = document.createElement('input')
    document.body.appendChild(other)
    await selectFirst(host)
    other.focus()
    const e = new KeyboardEvent('keydown', { code: 'KeyH', key: 'H', altKey: true, shiftKey: true, bubbles: true, cancelable: true })
    other.dispatchEvent(e)
    expect(e.defaultPrevented).toBe(false)
    expect(v.getAnnotations()).toHaveLength(0)
    other.remove()
  })

  it('a draft comment survives a scroll and a press outside the box', async () => {
    const { v, host, stage } = await open(sampleUrl)
    await selectFirst(host)
    buttonNamed(menu()!, 'Comment').click()
    const area = dialog()!.querySelector('textarea')!
    area.value = 'half written'
    stage.scrollTop = 50
    stage.dispatchEvent(new Event('scroll'))
    document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    await sleep(150)
    expect(dialog()).not.toBeNull()
    expect(dialog()!.querySelector('textarea')!.value).toBe('half written')
    area.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    expect(v.getAnnotations()[0]!.comment).toBe('half written')
  })

  it('a note is placed by a click in note mode, at the point clicked, also on a rotated page', async () => {
    const { v, host, page } = await open(sampleUrl)
    v.setAnnotationTool('note')
    expect(v.getState().annotationTool).toBe('note')
    const box = page.getBoundingClientRect()
    page.dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0, clientX: box.left + box.width * 0.25, clientY: box.top + box.height * 0.5 }))
    expect(v.getState().annotationTool).toBe('select')
    const area = dialog()!.querySelector('textarea')!
    area.value = 'a note'
    area.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    const note = v.getAnnotations()[0]!
    expect(note.type).toBe('note')
    const size = { w: note.rects[0]!.x / 0.25, h: note.rects[0]!.y / 0.5 } // page points implied by the fractions
    expect(size.w).toBeGreaterThan(300)
    expect(size.h).toBeGreaterThan(300)
    const marker = () => host.querySelector<HTMLElement>('.odv-annot-note')!
    const at = (): { x: number; y: number } => {
      const m = marker().getBoundingClientRect()
      const p = page.getBoundingClientRect()
      return { x: (m.left + m.width / 2 - p.left) / p.width, y: (m.top + m.height / 2 - p.top) / p.height }
    }
    expect(at().x).toBeCloseTo(0.25, 2)
    expect(at().y).toBeCloseTo(0.5, 2)
    await rotateTo(v, host, 90)
    // 90 clockwise: (x, y) of the page -> (1 - y, x) of the box.
    expect(at().x).toBeCloseTo(1 - 0.5, 2)
    expect(at().y).toBeCloseTo(0.25, 2)
    await rotateTo(v, host, 180)
    expect(at().x).toBeCloseTo(1 - 0.25, 2)
    expect(at().y).toBeCloseTo(1 - 0.5, 2)
  }, 60_000)
})

describe('annotations: drawing', () => {
  it('sits above the text layer and below the watermark, and does not take the pointer from the text', async () => {
    const { v, host, page } = await open(sampleUrl, { enabled: true }, { watermark: 'SECRET' })
    await selectFirst(host)
    buttonNamed(menu()!, 'Highlight').click()
    const layer = host.querySelector<HTMLElement>('.odv-annot-layer')!
    const textLayer = host.querySelector<HTMLElement>('.textLayer')!
    expect(textLayer.compareDocumentPosition(layer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    const fillsEl = layer.querySelector<HTMLElement>('.odv-annot-fills')!
    expect(getComputedStyle(fillsEl).mixBlendMode).toBe('multiply')
    expect(Number(getComputedStyle(fillsEl).zIndex)).toBeGreaterThanOrEqual(Number(getComputedStyle(textLayer).zIndex))
    // The watermark is still the last child of the page, with the top z-index.
    const wm = page.lastElementChild as HTMLElement
    expect(wm.hasAttribute('data-odv-watermark')).toBe(true)
    expect(Number(getComputedStyle(wm).zIndex)).toBeGreaterThan(Number(getComputedStyle(fillsEl).zIndex))
    expect(wm.compareDocumentPosition(layer) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy()
    // It stays that way after a zoom re-render.
    await zoomTo(v, host, 1.5)
    const wm2 = page.lastElementChild as HTMLElement
    expect(wm2.hasAttribute('data-odv-watermark')).toBe(true)
    // The pointer reaches the text under the highlight: selecting across it still works.
    const r = fills(host)[0]!.getBoundingClientRect()
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
    expect(hit?.closest('.odv-annot-layer')).toBeNull()
    expect(hit?.closest('.textLayer')).not.toBeNull()
  })

  it('a click on highlighted text opens its comment; the marker button is reachable by keyboard', async () => {
    const { v, host, page } = await open(sampleUrl)
    const a = v.addAnnotation({ type: 'highlight', page: 1, rects: [{ x: 50, y: 40, w: 200, h: 20 }], comment: 'see here', quote: 'a quote' })!
    await until(() => fills(host).length === 1, 'the highlight')
    const marker = host.querySelector<HTMLButtonElement>('.odv-annot-badge')!
    expect(marker.tagName).toBe('BUTTON')
    expect(marker.tabIndex).toBe(0)
    expect(marker.getAttribute('aria-label')).toBe('Highlight with comment: a quote')
    marker.focus()
    expect(document.activeElement).toBe(marker)
    marker.click()
    expect(dialog()!.textContent).toContain('see here')
    expect(dialog()!.textContent).toContain('a quote')
    dialog()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    expect(dialog()).toBeNull()
    expect(document.activeElement).toBe(host.querySelector('.odv-annot-badge'))
    // A click on the highlighted text (hit test through the page).
    const r = fills(host)[0]!.getBoundingClientRect()
    const target = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)!
    expect(page.contains(target)).toBe(true)
    target.dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }))
    expect(dialog()!.textContent).toContain('see here')
    buttonNamed(dialog()!, 'Delete').click()
    expect(v.getAnnotations().find((x) => x.id === a.id)).toBeUndefined()
    await until(() => fills(host).length === 0, 'the highlight to go')
  })

  it('survives its page being discarded and rendered again (scrolling away and back)', async () => {
    const { v, host, stage } = await open(manyUrl, { enabled: true })
    const pages = Array.from(host.querySelectorAll<HTMLElement>('.odv-pdf-page'))
    expect(pages.length).toBeGreaterThan(100)
    v.addAnnotation({ type: 'highlight', page: 1, rects: [{ x: 60, y: 60, w: 120, h: 14 }], quote: 'x' })
    await until(() => pages[0]!.querySelectorAll('.odv-annot-rect').length === 1, 'the highlight on page 1')
    const before = pages[0]!.querySelector<HTMLElement>('.odv-annot-rect')!.style.cssText
    stage.scrollTop = pages[150]!.offsetTop
    await until(() => pages[0]!.querySelector('canvas') === null && pages[0]!.querySelector('.odv-annot-layer') === null, 'page 1 to be released', 25_000)
    expect(v.getAnnotations()).toHaveLength(1)
    stage.scrollTop = 0
    await until(() => pages[0]!.querySelectorAll('.odv-annot-rect').length === 1, 'the highlight to come back', 25_000)
    expect(pages[0]!.querySelector<HTMLElement>('.odv-annot-rect')!.style.cssText).toBe(before)
  }, 60_000)

  it('has no layer on pages without annotations of their own, and none at all when disabled', async () => {
    const { v, host } = await open(sampleUrl, { enabled: false })
    expect(host.querySelector('.odv-annot-layer')).toBeNull()
    expect(v.getState().capabilities.annotate).toBe(false)
    expect(v.getResult()!.getAnnotations).toBeUndefined()
    const span = host.querySelector('.textLayer span')!
    selectNode(span)
    await sleep(400)
    expect(menu()).toBeNull()
  })
})

describe('annotations: API', () => {
  it('setAnnotations / getAnnotations round-trip through JSON, and invalid entries are skipped with a warning', async () => {
    const { v, host, warnings, changes } = await open(sampleUrl, { enabled: true, author: 'Ann', color: '#ffeb3b' })
    const saved: Annotation[] = [
      { id: 'a', type: 'highlight', page: 1, rects: [{ x: 50, y: 50, w: 100, h: 12 }], color: '#ff0000', comment: 'one', quote: 'q', author: 'Bob', createdAt: 5, updatedAt: 6 },
      { id: 'b', type: 'note', page: 1, rects: [{ x: 300, y: 300, w: 0, h: 0 }], color: '#00ff00', comment: 'two', createdAt: 7, updatedAt: 7 },
    ]
    expect(v.setAnnotations(JSON.parse(JSON.stringify(saved)))).toEqual({ loaded: 2, skipped: 0 })
    expect(v.getAnnotations()).toEqual(saved)
    expect(changes).toHaveLength(0) // loading is not a change
    await until(() => host.querySelectorAll('.odv-annot-rect, .odv-annot-note').length === 2, 'both drawn')
    expect(v.setAnnotations([...saved, { id: 'c', type: 'highlight', page: 99, rects: [], color: 'red' } as never])).toEqual({ loaded: 2, skipped: 1 })
    expect(warnings).toContain('annotations/invalid')
    const added = v.addAnnotation({ type: 'highlight', page: 1, rects: [{ x: 1, y: 1, w: 10, h: 10 }] })!
    expect(added).toMatchObject({ author: 'Ann', color: '#ffeb3b' })
    expect(changes.at(-1)).toMatchObject({ type: 'add', source: 'api' })
    expect(v.updateAnnotation(added.id, { comment: 'x' })!.comment).toBe('x')
    expect(v.removeAnnotation(added.id)).toBe(true)
    expect(() => v.addAnnotation({ type: 'highlight', page: 1, rects: [{ x: NaN, y: 0, w: 1, h: 1 }] })).toThrow(TypeError)
  })

  it('starts with the `annotations` option', async () => {
    const { v, host } = await open(sampleUrl, { enabled: true }, {
      annotations: [{ id: 'a', type: 'highlight', page: 1, rects: [{ x: 50, y: 50, w: 100, h: 12 }], color: '#ff0000', createdAt: 1, updatedAt: 1 }],
    })
    expect(v.getAnnotations().map((a) => a.id)).toEqual(['a'])
    await until(() => fills(host).length === 1, 'the initial highlight')
  })
})

describe('annotations: read only', () => {
  it('shows saved annotations and their comments but offers no way to change them', async () => {
    const { v, host, changes } = await open(sampleUrl, { enabled: true, readOnly: true }, {
      annotations: [{ id: 'a', type: 'highlight', page: 1, rects: [{ x: 50, y: 50, w: 100, h: 12 }], color: '#ff0000', comment: 'kept', createdAt: 1, updatedAt: 1 }],
    })
    await until(() => fills(host).length === 1, 'the highlight')
    // No menu for a selection, no shortcut, no note tool.
    selectNode(host.querySelector('.textLayer span')!)
    await sleep(400)
    expect(menu()).toBeNull()
    document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyH', key: 'H', altKey: true, shiftKey: true, bubbles: true }))
    v.setAnnotationTool('note')
    expect(v.getState().annotationTool).toBe('select')
    // The comment can be read, not edited or deleted.
    host.querySelector<HTMLButtonElement>('.odv-annot-badge')!.click()
    expect(dialog()!.textContent).toContain('kept')
    expect(Array.from(dialog()!.querySelectorAll('button')).map((b) => b.textContent)).toEqual(['Close'])
    expect(dialog()!.querySelector('textarea')).toBeNull()
    expect(v.getAnnotations()).toHaveLength(1)
    expect(changes).toHaveLength(0)
  })
})

describe('annotations: hostile text', () => {
  it('shows a comment, an author and a quote containing markup as text only', async () => {
    const payload = '<img src=x onerror="window.__odvXss=1">'
    const { v, host } = await open(sampleUrl)
    v.addAnnotation({ type: 'highlight', page: 1, rects: [{ x: 50, y: 50, w: 100, h: 12 }], comment: payload, author: payload, quote: payload })
    v.addAnnotation({ type: 'note', page: 1, rects: [{ x: 300, y: 300, w: 0, h: 0 }], comment: '<img src=x onerror=alert(1)>', author: payload })
    await until(() => host.querySelectorAll('.odv-annot-badge, .odv-annot-note').length === 2, 'markers')
    for (const marker of Array.from(host.querySelectorAll<HTMLElement>('.odv-annot-badge, .odv-annot-note'))) {
      marker.click()
      const d = dialog()!
      expect(d.querySelector('img')).toBeNull()
      expect(d.textContent!.includes('<img src=x')).toBe(true)
      d.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    }
    await sleep(300) // an image with a broken src would have fired onerror by now
    expect(document.querySelectorAll('img[src="x"]')).toHaveLength(0)
    expect((window as any).__odvXss).toBeUndefined()
    // Editing text typed by the user also stays text.
    host.querySelector<HTMLButtonElement>('.odv-annot-badge')!.click()
    buttonNamed(dialog()!, 'Edit').click()
    const area = dialog()!.querySelector('textarea')!
    expect(area.value).toBe(payload)
    area.value = '<b>bold</b>'
    area.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    host.querySelector<HTMLButtonElement>('.odv-annot-badge')!.click()
    expect(dialog()!.querySelector('b')).toBeNull()
    expect(dialog()!.querySelector('.odv-annot-pop-comment')!.textContent).toBe('<b>bold</b>')
  })
})

describe('annotations: search highlights', () => {
  it('keep both visible: the search highlight lives in the text layer under the multiply overlay', async () => {
    const { v, host } = await open(sampleUrl)
    v.addAnnotation({ type: 'highlight', page: 1, rects: [{ x: 40, y: 40, w: 300, h: 30 }] })
    expect(await v.search('Microsoft')).toBeGreaterThan(0)
    expect((CSS as any).highlights.has('odv-search')).toBe(true)
    await until(() => fills(host).length === 1, 'the highlight')
    const color = getComputedStyle(fills(host)[0]!).backgroundColor
    // The default colour is green, not the yellow of the search highlight (rgba(255,213,0,.45)).
    expect(color).not.toBe('rgba(255, 213, 0, 0.45)')
    expect(getComputedStyle(host.querySelector('.odv-annot-fills')!).mixBlendMode).toBe('multiply')
  })
})

/** Run `trigger`, and capture what the print frame looks like when its print() is called. */
function capturePrint<T>(trigger: () => void, capture: (doc: Document, frame: HTMLIFrameElement) => Promise<T> | T): Promise<T> {
  return new Promise((resolve, reject) => {
    const seen = new Set(document.querySelectorAll('iframe'))
    const mo = new MutationObserver(() => {
      const frame = Array.from(document.querySelectorAll('iframe')).find((f) => !seen.has(f))
      if (!frame) return
      mo.disconnect()
      const win = frame.contentWindow!
      win.print = () => {
        Promise.resolve(capture(win.document, frame)).then(resolve, reject)
      }
    })
    mo.observe(document.body, { childList: true })
    setTimeout(() => reject(new Error('print() was never called')), 20_000)
    trigger()
  })
}

/** How many pixels of `img` inside `box` (fractions of the image) are green-tinted (the highlight over white paper). */
async function greenPixels(img: HTMLImageElement, box: { x: number; y: number; w: number; h: number }): Promise<number> {
  await img.decode()
  const c = document.createElement('canvas')
  c.width = img.naturalWidth
  c.height = img.naturalHeight
  const ctx = c.getContext('2d')!
  ctx.drawImage(img, 0, 0)
  const x = Math.floor(box.x * c.width)
  const y = Math.floor(box.y * c.height)
  const w = Math.max(1, Math.floor(box.w * c.width))
  const h = Math.max(1, Math.floor(box.h * c.height))
  const d = ctx.getImageData(x, y, w, h).data
  let n = 0
  for (let i = 0; i < d.length; i += 4) if (d[i + 1]! > d[i]! + 40 && d[i + 1]! > d[i + 2]! + 20) n++
  return n
}

describe('annotations: printing', () => {
  it('prints page images with the highlight painted in, and the original file when there is none', async () => {
    const { v, host } = await open(sampleUrl)
    const span = host.querySelector<HTMLElement>('.textLayer span')!
    selectNode(span)
    await until(() => !!menu(), 'the annotate menu')
    buttonNamed(menu()!, 'Highlight').click()
    const a = v.getAnnotations()[0]!
    const size = { w: 612, h: 792 } // sample.pdf is Letter
    const box = { x: a.rects[0]!.x / size.w, y: a.rects[0]!.y / size.h, w: a.rects[0]!.w / size.w, h: a.rects[0]!.h / size.h }

    const out = await capturePrint(
      () => v.print(),
      async (doc, frame) => {
        const img = doc.querySelector<HTMLImageElement>('.odv-print-pdfpage img')!
        return { src: frame.getAttribute('src'), green: await greenPixels(img, box), watermarks: doc.querySelectorAll('[data-odv-watermark]').length }
      },
    )
    expect(out.src).toBeNull() // not the original file
    expect(out.green).toBeGreaterThan(200)
    expect(out.watermarks).toBe(0)

    v.removeAnnotation(a.id)
    v.print()
    await sleep(150)
    const frame = Array.from(document.querySelectorAll('iframe')).at(-1)!
    expect(frame.getAttribute('src')).toMatch(/^blob:/)
  })
})
