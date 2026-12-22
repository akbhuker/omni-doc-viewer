/**
 * Selection events and page-relative rects with real renderers.
 */
import { describe, it, expect, afterEach } from 'vitest'
import { createViewer } from '../../src/core'
import type { DocumentSelection, ViewerController } from '../../src/core'
import sampleUrl from '../../demo/public/samples/sample.pdf?url'
import docxUrl from '../../demo/public/samples/sample.docx?url'
import mdUrl from '../../demo/public/samples/sample.md?url'
import txtUrl from '../../demo/public/samples/sample.txt?url'

let viewer: ViewerController | undefined
let root: HTMLDivElement | undefined
let events: Array<DocumentSelection | null> = []

afterEach(() => {
  document.getSelection()?.removeAllRanges()
  viewer?.destroy()
  viewer = undefined
  root?.remove()
  root = undefined
})

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function until(cond: () => boolean, what = 'condition', timeout = 60_000): Promise<void> {
  const start = performance.now()
  while (!cond()) {
    if (performance.now() - start > timeout) throw new Error(`timeout waiting for ${what}`)
    await sleep(40)
  }
}

async function open(url: string): Promise<{ v: ViewerController; host: HTMLElement; stage: HTMLElement }> {
  events = []
  root = document.createElement('div')
  root.innerHTML =
    '<p id="outside">toolbar and search text</p><div id="stage" style="width:800px;height:600px;overflow:auto;scroll-behavior:auto"><div id="host"></div></div>'
  document.body.appendChild(root)
  const host = root.querySelector<HTMLElement>('#host')!
  const stage = root.querySelector<HTMLElement>('#stage')!
  viewer = createViewer({
    host,
    scrollElement: stage,
    pagination: true,
    initialViewMode: 'continuous',
    onSelectionChange: (s) => events.push(s),
  })
  await viewer.load(url)
  return { v: viewer, host, stage }
}

function selectNode(node: Node): void {
  const r = document.createRange()
  r.selectNodeContents(node)
  const sel = document.getSelection()!
  sel.removeAllRanges()
  sel.addRange(r)
}

const near = (a: number, b: number, tol = 0.01) => Math.abs(a - b) <= tol

describe('selection (real browser)', () => {
  it('pdf: reports the selected text, its page and page-relative rects, debounced', async () => {
    const { v, host } = await open(sampleUrl)
    await until(() => host.querySelectorAll('.textLayer span').length > 0, 'text layer')
    const first = host.querySelector('.textLayer span')!
    selectNode(first)
    expect(events).toHaveLength(0) // debounced
    await until(() => events.length > 0, 'selection event')
    expect(events).toHaveLength(1)
    const s = events[0]!
    expect(s.text.trim()).toBe('omni-doc-viewer')
    expect(s.page).toBe(1)
    expect(s.range.toString().trim()).toBe('omni-doc-viewer')
    expect(s.rects.length).toBeGreaterThan(0)
    for (const r of s.rects) {
      expect(r.page).toBe(1)
      expect(r.x).toBeGreaterThanOrEqual(0)
      expect(r.y).toBeGreaterThanOrEqual(0)
      expect(r.x + r.width).toBeLessThanOrEqual(1.0001)
      expect(r.y + r.height).toBeLessThanOrEqual(1.0001)
      expect(r.width).toBeGreaterThan(0.05)
      expect(r.height).toBeGreaterThan(0.005)
      expect(r.height).toBeLessThan(0.1)
    }
    // It is the title: near the top of the page.
    expect(s.rects[0]!.y).toBeLessThan(0.3)
    expect(v.getSelection()!.text.trim()).toBe('omni-doc-viewer')

    document.getSelection()!.removeAllRanges()
    await until(() => events.length === 2, 'null event')
    expect(events[1]).toBeNull()
    expect(v.getSelection()).toBeNull()
  })

  it('pdf: rects do not change with zoom (immediately or after the re-raster) or scroll', async () => {
    const { v, host, stage } = await open(sampleUrl)
    await until(() => host.querySelectorAll('.textLayer span').length > 1, 'text layer')
    const selectFirstTwo = () => {
      const spans = host.querySelectorAll('.textLayer span')
      const r = document.createRange()
      r.setStart(spans[0]!.firstChild!, 0)
      r.setEnd(spans[1]!.firstChild!, spans[1]!.firstChild!.textContent!.length)
      document.getSelection()!.removeAllRanges()
      document.getSelection()!.addRange(r)
      return v.getSelection()!.rects
    }
    const base = selectFirstTwo()
    expect(base.length).toBeGreaterThan(0)

    const same = (a: typeof base, b: typeof base) => {
      expect(b).toHaveLength(a.length)
      a.forEach((x, i) => {
        expect(near(x.x, b[i]!.x), `x ${x.x} vs ${b[i]!.x}`).toBe(true)
        expect(near(x.y, b[i]!.y), `y ${x.y} vs ${b[i]!.y}`).toBe(true)
        expect(near(x.width, b[i]!.width), `w ${x.width} vs ${b[i]!.width}`).toBe(true)
        expect(near(x.height, b[i]!.height), `h ${x.height} vs ${b[i]!.height}`).toBe(true)
      })
    }
    v.setZoom(2) // CSS zoom first (same range, new geometry), native re-raster ~150 ms later
    same(base, v.getSelection()!.rects)
    stage.scrollTop = 40
    stage.scrollLeft = 20
    same(base, v.getSelection()!.rects)
    const oldLayer = host.querySelector('.textLayer')
    await until(() => (host.querySelector('canvas')?.width ?? 0) > 1500 && host.querySelector('.textLayer') !== oldLayer, 'rescale')
    same(base, selectFirstTwo())
    // Zooming out: wait for the re-raster to land (a fresh text layer at the small canvas), not for a fixed time. Until
    // it lands the old layer is still on screen, scaled by CSS, and WebKit lays its small text out wider (the first
    // rect is 0.40 of the page instead of 0.29) for as long as the re-raster takes: ~150 ms on a quiet machine, over a
    // second on a busy one.
    const zoomedLayer = host.querySelector('.textLayer')
    v.setZoom(0.6)
    await until(() => (host.querySelector('canvas')?.width ?? Infinity) < 700 && host.querySelector('.textLayer') !== zoomedLayer, 'rescale down')
    same(base, selectFirstTwo())
  })

  it('docx: text, page and rects', async () => {
    const { v, host } = await open(docxUrl)
    const p = host.querySelectorAll('section p')[1]!
    selectNode(p)
    await until(() => events.length > 0, 'selection event')
    const s = events.at(-1)!
    expect(s.text).toContain('A sample Word document')
    expect(s.page).toBe(1)
    expect(s.rects.length).toBeGreaterThan(0)
    s.rects.forEach((r) => {
      expect(r.x).toBeGreaterThanOrEqual(0)
      expect(r.x + r.width).toBeLessThanOrEqual(1.0001)
      expect(r.y + r.height).toBeLessThanOrEqual(1.0001)
    })
    expect(v.getSelection()!.text).toBe(s.text)
  })

  it('markdown and text: the whole content is the page box', async () => {
    const md = await open(mdUrl)
    selectNode(md.host.querySelector('h1')!)
    await until(() => events.length > 0, 'md event')
    expect(events.at(-1)).toMatchObject({ text: 'omni-doc-viewer', page: 1 })
    expect(events.at(-1)!.rects[0]).toMatchObject({ page: 1 })
    expect(events.at(-1)!.rects[0]!.y).toBeLessThan(0.3) // near the top of the content
    viewer!.destroy()
    root!.remove()

    const txt = await open(txtUrl)
    const pre = txt.host.querySelector('pre')!
    const range = document.createRange()
    range.setStart(pre.firstChild!, 0)
    range.setEnd(pre.firstChild!, 5)
    document.getSelection()!.removeAllRanges()
    document.getSelection()!.addRange(range)
    await until(() => events.length > 0, 'text event')
    expect(events.at(-1)!.text).toBe(pre.firstChild!.textContent!.slice(0, 5))
    expect(events.at(-1)!.rects.length).toBeGreaterThan(0)
  })

  it('ignores selections outside the document host (toolbar, search box)', async () => {
    const { host } = await open(sampleUrl)
    await until(() => host.querySelectorAll('.textLayer span').length > 0, 'text layer')
    selectNode(root!.querySelector('#outside')!)
    await sleep(300)
    expect(events).toHaveLength(0)
    selectNode(host.querySelector('.textLayer span')!)
    await until(() => events.length === 1, 'inside')
    selectNode(root!.querySelector('#outside')!)
    await until(() => events.length === 2, 'moved outside')
    expect(events[1]).toBeNull()
  })

  it('stops reporting after destroy', async () => {
    const { v, host } = await open(sampleUrl)
    await until(() => host.querySelectorAll('.textLayer span').length > 0, 'text layer')
    selectNode(host.querySelector('.textLayer span')!)
    v.destroy()
    await sleep(300)
    expect(events).toHaveLength(0)
  })
})
