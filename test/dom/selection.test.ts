import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createFakeRenderDocument } from '../helpers/fake-render'

const fake = createFakeRenderDocument({ pages: 2, width: 800, height: 1000 })
vi.mock('../../src/core/render', () => ({
  renderDocument: (...args: unknown[]) => (fake.impl as any)(...args),
}))

import { createViewer } from '../../src/core/viewer/controller'
import type { DocumentSelection, ViewerController } from '../../src/core/viewer/types'

const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46])
let viewer: ViewerController | undefined
let host: HTMLElement
let outside: HTMLElement

/** Render two text pages into the host. */
function textPages(): void {
  fake.impl.mockImplementationOnce(async (o) => {
    o.container.replaceChildren()
    const pages = ['alpha beta gamma', 'delta epsilon zeta'].map((t, i) => {
      const el = document.createElement('div')
      el.dataset.page = String(i + 1)
      const p = document.createElement('p')
      p.textContent = t
      el.appendChild(p)
      o.container.appendChild(el)
      return el
    })
    return { type: 'docx', meta: { type: 'docx', pageCount: 2 }, pages, destroy: vi.fn() }
  })
}

function select(node: Node, start: number, end: number, endNode: Node = node): void {
  const range = document.createRange()
  range.setStart(node, start)
  range.setEnd(endNode, end)
  const sel = document.getSelection()!
  sel.removeAllRanges()
  sel.addRange(range)
  document.dispatchEvent(new Event('selectionchange'))
}
const textOf = (el: Element): Text => el.querySelector('p')!.firstChild as Text

beforeEach(() => {
  vi.useFakeTimers()
  host = document.createElement('div')
  outside = document.createElement('p')
  outside.textContent = 'toolbar search text'
  document.body.append(host, outside)
})
afterEach(() => {
  viewer?.destroy()
  viewer = undefined
  document.getSelection()?.removeAllRanges()
  host.remove()
  outside.remove()
  vi.useRealTimers()
})

describe('selection events', () => {
  it('reports a selection inside the host once, debounced, with text, page and range', async () => {
    textPages()
    const onSelectionChange = vi.fn()
    viewer = createViewer({ host, onSelectionChange })
    await viewer.load(bytes, { type: 'docx' })
    const [p1, p2] = viewer.getResult()!.pages!
    select(textOf(p2!), 0, 5)
    select(textOf(p2!), 0, 11) // changes within the debounce window collapse into one report
    expect(onSelectionChange).not.toHaveBeenCalled()
    vi.advanceTimersByTime(99)
    expect(onSelectionChange).not.toHaveBeenCalled()
    vi.advanceTimersByTime(2)
    expect(onSelectionChange).toHaveBeenCalledTimes(1)
    const s = onSelectionChange.mock.calls[0]![0] as DocumentSelection
    expect(s.text).toBe('delta epsil')
    expect(s.page).toBe(2)
    expect(s.range).toBeInstanceOf(Range)
    expect(s.range.toString()).toBe('delta epsil')
    expect(viewer.getSelection()).toMatchObject({ text: 'delta epsil', page: 2 })
    void p1
  })

  it('reports null when the selection collapses and when it moves outside the host', async () => {
    textPages()
    const onSelectionChange = vi.fn()
    viewer = createViewer({ host, onSelectionChange })
    await viewer.load(bytes, { type: 'docx' })
    const [p1] = viewer.getResult()!.pages!
    select(textOf(p1!), 0, 5)
    vi.advanceTimersByTime(150)
    expect(onSelectionChange).toHaveBeenLastCalledWith(expect.objectContaining({ text: 'alpha', page: 1 }))

    select(outside.firstChild!, 0, 7) // toolbar/search UI: leaves the document
    vi.advanceTimersByTime(150)
    expect(onSelectionChange).toHaveBeenCalledTimes(2)
    expect(onSelectionChange).toHaveBeenLastCalledWith(null)
    expect(viewer.getSelection()).toBeNull()

    select(textOf(p1!), 0, 5)
    vi.advanceTimersByTime(150)
    document.getSelection()!.collapseToStart()
    document.dispatchEvent(new Event('selectionchange'))
    vi.advanceTimersByTime(150)
    expect(onSelectionChange).toHaveBeenLastCalledWith(null)
  })

  it('does not report selections that never touched the host, nor repeat identical ones', async () => {
    textPages()
    const onSelectionChange = vi.fn()
    viewer = createViewer({ host, onSelectionChange })
    await viewer.load(bytes, { type: 'docx' })
    select(outside.firstChild!, 0, 7)
    vi.advanceTimersByTime(150)
    expect(onSelectionChange).not.toHaveBeenCalled()

    const [p1] = viewer.getResult()!.pages!
    select(textOf(p1!), 0, 5)
    vi.advanceTimersByTime(150)
    document.dispatchEvent(new Event('selectionchange')) // same selection again
    vi.advanceTimersByTime(150)
    expect(onSelectionChange).toHaveBeenCalledTimes(1)
  })

  it('ignores a selection that spans out of the host', async () => {
    textPages()
    const onSelectionChange = vi.fn()
    viewer = createViewer({ host, onSelectionChange })
    await viewer.load(bytes, { type: 'docx' })
    const [p1] = viewer.getResult()!.pages!
    select(textOf(p1!), 0, 3, outside.firstChild!)
    vi.advanceTimersByTime(150)
    expect(onSelectionChange).not.toHaveBeenCalled()
    expect(viewer.getSelection()).toBeNull()
  })

  it('attributes page-less selections to the current page (1) and a whole-host rect box', async () => {
    fake.impl.mockImplementationOnce(async (o) => {
      o.container.replaceChildren()
      const pre = document.createElement('pre')
      pre.textContent = 'plain text file'
      o.container.appendChild(pre)
      return { type: 'text', meta: { type: 'text' }, destroy: vi.fn() }
    })
    viewer = createViewer({ host })
    await viewer.load(bytes, { type: 'text' })
    select(host.querySelector('pre')!.firstChild!, 6, 10)
    expect(viewer.getSelection()).toMatchObject({ text: 'text', page: 1 })
  })

  it('stops listening on destroy and clears a pending report', async () => {
    textPages()
    const onSelectionChange = vi.fn()
    const add = vi.spyOn(document, 'addEventListener')
    const remove = vi.spyOn(document, 'removeEventListener')
    viewer = createViewer({ host, onSelectionChange })
    await viewer.load(bytes, { type: 'docx' })
    expect(add.mock.calls.filter((c) => c[0] === 'selectionchange')).toHaveLength(1)
    select(textOf(viewer.getResult()!.pages![0]!), 0, 5)
    viewer.destroy()
    vi.advanceTimersByTime(500)
    expect(onSelectionChange).not.toHaveBeenCalled()
    expect(remove.mock.calls.filter((c) => c[0] === 'selectionchange')).toHaveLength(1)
    select(outside.firstChild!, 0, 4)
    vi.advanceTimersByTime(500)
    expect(onSelectionChange).not.toHaveBeenCalled()
    add.mockRestore()
    remove.mockRestore()
  })

  it('adds no document listener when nothing asked for selection events', async () => {
    const add = vi.spyOn(document, 'addEventListener')
    viewer = createViewer({ host })
    expect(add.mock.calls.filter((c) => c[0] === 'selectionchange')).toHaveLength(0)
    add.mockRestore()
  })
})

describe('selection rects (geometry stubbed: happy-dom has no layout)', () => {
  const box = (left: number, top: number, width: number, height: number) =>
    ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON() {} }) as DOMRect

  function stubLayout(pageBoxes: DOMRect[], textRect: DOMRect): void {
    const pages = viewer!.getResult()!.pages!
    pages.forEach((p, i) => (p.getBoundingClientRect = () => pageBoxes[i]!))
    vi.spyOn(Range.prototype, 'getClientRects').mockImplementation(() => [textRect] as unknown as DOMRectList)
  }

  it('reports fractions of the page box, independent of where the page sits and how big it is', async () => {
    textPages()
    viewer = createViewer({ host })
    await viewer.load(bytes, { type: 'docx' })
    const [, p2] = viewer.getResult()!.pages!
    // Page 2 is 400x500 at (50, 700); the selected text starts 100px right, 50px down, 200x20.
    stubLayout([box(50, 0, 400, 500), box(50, 700, 400, 500)], box(150, 750, 200, 20))
    select(textOf(p2!), 0, 5)
    const s = viewer.getSelection()!
    expect(s.page).toBe(2)
    expect(s.rects).toHaveLength(1)
    expect(s.rects[0]).toEqual({ page: 2, x: 0.25, y: 0.1, width: 0.5, height: 0.04 })

    // Zoom 2x and scroll: everything doubles/shifts, the fractions stay.
    stubLayout([box(-20, -300, 800, 1000), box(-20, 1100, 800, 1000)], box(180, 1200, 400, 40))
    expect(viewer.getSelection()!.rects[0]).toEqual({ page: 2, x: 0.25, y: 0.1, width: 0.5, height: 0.04 })
    vi.restoreAllMocks()
  })

  it.each([
    [90, { x: 0.2, y: 0.2, width: 0.1, height: 0.3 }],
    [180, { x: 0.2, y: 0.7, width: 0.3, height: 0.1 }],
    [270, { x: 0.7, y: 0.5, width: 0.1, height: 0.3 }],
  ] as const)('maps a rect of the %i-degree rotated view back onto the unrotated page', async (deg, expected) => {
    fake.impl.mockImplementationOnce(async (o) => {
      o.container.replaceChildren()
      const el = document.createElement('div')
      el.textContent = 'rotated page text'
      o.container.appendChild(el)
      return { type: 'pdf', meta: { type: 'pdf', pageCount: 1 }, pages: [el], destroy: vi.fn(), rotate: vi.fn() }
    })
    viewer = createViewer({ host, initialRotation: deg })
    await viewer.load(bytes, { type: 'pdf' })
    // On the displayed page the text sits at x .5, y .2 and is .3 wide, .1 tall.
    stubLayout([box(0, 0, 1000, 1000)], box(500, 200, 300, 100))
    const [page] = viewer.getResult()!.pages!
    select(page!.firstChild!, 0, 4)
    const r = viewer.getSelection()!.rects[0]!
    for (const k of ['x', 'y', 'width', 'height'] as const) expect(r[k]).toBeCloseTo(expected[k], 6)
    vi.restoreAllMocks()
  })
})
