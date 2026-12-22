/**
 * Zoom beyond the viewer width (real Chrome): pages must grow past the stage
 * (no max-width cap), stay fully reachable by scrolling, and 'auto' must
 * shrink-to-fit without ever enlarging.
 */
import { describe, it, expect, afterEach } from 'vitest'
import { createViewer } from '../../src/core'
import type { ViewerController } from '../../src/core'
import { ensureStyles } from '../../src/core/styles'
import { TOOLBAR_CSS } from '../../src/react/styles'
import pdfUrl from '../../demo/public/samples/sample.pdf?url'
import docxUrl from '../../demo/public/samples/sample.docx?url'
import pptxUrl from '../../demo/public/samples/sample.pptx?url'
import tiffUrl from '../../demo/public/samples/sample.tiff?url'

let viewer: ViewerController | undefined
let stage: HTMLDivElement | undefined

afterEach(() => {
  viewer?.destroy()
  viewer = undefined
  stage?.remove()
  stage = undefined
})

interface Mounted {
  stage: HTMLDivElement
  host: HTMLDivElement
}

/** A stage the way <DocViewer> builds it (`.odv-pg-stage`), or a bare scroller. */
function mount(width: number, opts: { bare?: boolean; height?: number } = {}): Mounted {
  ensureStyles('odv-pg-styles', TOOLBAR_CSS)
  stage = document.createElement('div')
  if (opts.bare) stage.style.cssText = 'overflow:auto'
  else stage.className = 'odv-pg-stage'
  stage.style.width = `${width}px`
  stage.style.height = `${opts.height ?? 700}px`
  stage.style.scrollBehavior = 'auto'
  const host = document.createElement('div')
  stage.appendChild(host)
  document.body.appendChild(stage)
  return { stage, host }
}

async function until(cond: () => boolean, what = 'condition', timeout = 60_000): Promise<void> {
  const start = performance.now()
  while (!cond()) {
    if (performance.now() - start > timeout) throw new Error(`timeout waiting for ${what}`)
    await new Promise((r) => setTimeout(r, 40))
  }
}

const settle = (ms = 400) => new Promise((r) => setTimeout(r, ms))

type Fmt = { name: string; url: string; selector: string; type?: 'image' }
const FORMATS: Fmt[] = [
  { name: 'pdf', url: pdfUrl, selector: '.odv-pdf-page' },
  { name: 'docx', url: docxUrl, selector: '.odv-docx section' },
  { name: 'pptx', url: pptxUrl, selector: '.pptx-preview-slide-wrapper' },
  { name: 'tiff', url: tiffUrl, selector: '.odv-tiff-page' },
]

const pageEl = (host: HTMLElement, sel: string): HTMLElement => host.querySelector<HTMLElement>(sel)!
const widthOf = (el: HTMLElement): number => el.getBoundingClientRect().width

/** Waits until the element's width has not changed for a moment (a first render may still be landing). */
async function stableWidth(el: HTMLElement, quietMs = 300): Promise<void> {
  let last = -1
  let since = performance.now()
  await until(() => {
    const w = widthOf(el)
    if (w !== last) {
      last = w
      since = performance.now()
    }
    return w > 0 && performance.now() - since >= quietMs
  }, 'the page width to be stable')
}

/** Wait until the CSS-zoom compensation (after a native re-raster) has settled. */
async function settled(host: HTMLElement): Promise<void> {
  await until(() => host.style.getPropertyValue('zoom') === '1' || host.style.getPropertyValue('zoom') === '', 'rescale to settle')
}

describe.each(FORMATS)('zoom past the viewer width: $name', ({ url, selector, name }) => {
  it('page width scales with zoom (no cap), the stage scrolls, and the left edge stays reachable', async () => {
    const { stage, host } = mount(1100)
    viewer = createViewer({ host, scrollElement: stage, pagination: true, initialZoom: 1 })
    await viewer.load(url)
    const page = pageEl(host, selector)
    await settle()
    const base = widthOf(page)
    expect(base).toBeGreaterThan(300)

    let prev = base
    for (const z of [1.5, 2, 3]) {
      viewer.setZoom(z)
      // Instant CSS zoom, then (when supported) the crisp re-raster: both ~ z × base.
      await until(() => Math.abs(widthOf(page) / base - z) < 0.04, `width ≈ ${z}x`)
      expect(widthOf(page)).toBeGreaterThan(prev)
      prev = widthOf(page)
      if (name === 'pdf') {
        await settled(host)
        await settle()
        expect(widthOf(page) / base).toBeGreaterThan(z - 0.05)
        expect(widthOf(page) / base).toBeLessThan(z + 0.05)
      }
    }

    // Wider than the stage → real horizontal scroll, and both edges reachable.
    expect(widthOf(page)).toBeGreaterThan(stage.clientWidth)
    expect(stage.scrollWidth).toBeGreaterThan(stage.clientWidth)
    stage.scrollLeft = 0
    expect(page.getBoundingClientRect().left).toBeGreaterThanOrEqual(stage.getBoundingClientRect().left - 0.5)
    stage.scrollLeft = stage.scrollWidth
    expect(page.getBoundingClientRect().right).toBeLessThanOrEqual(stage.getBoundingClientRect().right + 0.5)
  })

  it("initialZoom 'auto' fits a page wider than the viewer (500px and 800px) and never enlarges", async () => {
    for (const w of [500, 800]) {
      const m = mount(w)
      viewer = createViewer({ host: m.host, scrollElement: m.stage, pagination: true, initialZoom: 'auto' })
      await viewer.load(url)
      const page = pageEl(m.host, selector)
      await settle(600)
      const avail = m.stage.clientWidth - 36
      const z = viewer.getState().zoom
      expect(z, `${name} @${w}`).toBeLessThanOrEqual(1)
      // Zoom is rounded to 2 decimals, so the page can overshoot by ~1.5%.
      expect(widthOf(page), `${name} @${w}`).toBeLessThanOrEqual(avail * 1.02)
      expect(m.stage.scrollWidth).toBeLessThanOrEqual(m.stage.clientWidth)
      viewer.destroy()
      m.stage.remove()
    }
  })

  it("initialZoom 'auto' leaves a page that already fits at 1", async () => {
    const { stage, host } = mount(1400)
    viewer = createViewer({ host, scrollElement: stage, pagination: true, initialZoom: 'auto' })
    await viewer.load(url)
    await settle(600)
    expect(viewer.getState().zoom).toBe(1)
  })
})

describe('zoom works without the .odv-pg-stage class (core users)', () => {
  it('lets a PDF page exceed a bare scroller and still reach its left edge', async () => {
    const { stage, host } = mount(500, { bare: true })
    viewer = createViewer({ host, scrollElement: stage, pagination: true, initialZoom: 1 })
    await viewer.load(pdfUrl)
    const page = pageEl(host, '.odv-pdf-page')
    await settle()
    const base = widthOf(page)
    viewer.setZoom(2)
    await until(() => Math.abs(widthOf(page) / base - 2) < 0.04, 'width ≈ 2x')
    expect(widthOf(page)).toBeGreaterThan(stage.clientWidth)
    expect(stage.scrollWidth).toBeGreaterThan(stage.clientWidth)
    stage.scrollLeft = 0
    expect(page.getBoundingClientRect().left).toBeGreaterThanOrEqual(stage.getBoundingClientRect().left - 0.5)
  })
})

describe('plain (non-pagination) mode still fits the container', () => {
  it.each(FORMATS)('$name page is capped to the container width', async ({ url, selector }) => {
    const { stage, host } = mount(400, { bare: true })
    viewer = createViewer({ host, scrollElement: stage, pagination: false })
    await viewer.load(url)
    const page = pageEl(host, selector)
    await settle(600)
    expect(widthOf(page)).toBeLessThanOrEqual(host.getBoundingClientRect().width + 1)
    expect(host.style.getPropertyValue('--odv-page-max-width')).toBe('')
  })
})

describe('image zoom', () => {
  async function png(w: number, h: number): Promise<Uint8Array> {
    const c = document.createElement('canvas')
    c.width = w
    c.height = h
    const g = c.getContext('2d')!
    g.fillStyle = '#3b82f6'
    g.fillRect(0, 0, w, h)
    const blob: Blob = await new Promise((res) => c.toBlob((b) => res(b!), 'image/png'))
    return new Uint8Array(await blob.arrayBuffer())
  }

  it('grows past the stage, scrolls, and keeps the left edge reachable', async () => {
    const { stage, host } = mount(800)
    viewer = createViewer({ host, scrollElement: stage, pagination: true, initialZoom: 1 })
    await viewer.load(await png(600, 400), { type: 'image' })
    const img = host.querySelector<HTMLImageElement>('img')!
    expect(widthOf(img)).toBeCloseTo(600, 0)
    viewer.setZoom(2)
    await until(() => Math.abs(widthOf(img) - 1200) < 2, 'image 2x')
    expect(stage.scrollWidth).toBeGreaterThan(stage.clientWidth)
    stage.scrollLeft = 0
    expect(img.getBoundingClientRect().left).toBeGreaterThanOrEqual(stage.getBoundingClientRect().left - 0.5)
  })

  it("'auto' fits an image wider than the viewer (needs the decoded size) and fit-width works", async () => {
    const { stage, host } = mount(800)
    viewer = createViewer({ host, scrollElement: stage, pagination: true, initialZoom: 'auto' })
    await viewer.load(await png(1500, 1000), { type: 'image' })
    const img = host.querySelector<HTMLImageElement>('img')!
    expect(viewer.getState().zoom).toBeCloseTo((800 - 36) / 1500, 1)
    expect(widthOf(img)).toBeLessThanOrEqual((800 - 36) * 1.02)
  })

  it('does not enlarge a small image on auto and still rotates by CSS', async () => {
    const { stage, host } = mount(800)
    viewer = createViewer({ host, scrollElement: stage, pagination: true, initialZoom: 'auto' })
    await viewer.load(await png(300, 200), { type: 'image' })
    expect(viewer.getState().zoom).toBe(1)
    viewer.rotate(90)
    expect(host.querySelector<HTMLImageElement>('img')!.style.transform).toBe('rotate(90deg)')
  })

  it('a broken image does not fail the render', async () => {
    const { stage, host } = mount(800)
    viewer = createViewer({ host, scrollElement: stage, pagination: true, initialZoom: 'auto' })
    // PNG signature followed by garbage: detected as an image, undecodable.
    const bad = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4, 5, 6])
    await viewer.load(bad, { type: 'image' })
    expect(viewer.getState().status).toBe('loaded')
  })
})

describe.each(FORMATS)('fit stays fitted as the viewer resizes: $name', ({ url, selector, name }) => {
  it("'auto': 1100 -> 600 -> 1100 shrinks to fit, then returns to 100%", async () => {
    const { stage, host } = mount(1100)
    viewer = createViewer({ host, scrollElement: stage, pagination: true, initialZoom: 'auto' })
    await viewer.load(url)
    const page = pageEl(host, selector)
    await stableWidth(page)
    const base = widthOf(page)
    expect(viewer.getState().zoom).toBe(1)
    expect(base).toBeGreaterThan(300)

    // Each step waits for the page to reach the size the zoom asks for (a re-raster lands some time after the zoom
    // changes, longer on a loaded machine), then asserts it; the bounds themselves are unchanged.
    stage.style.width = '600px'
    await until(() => viewer!.getState().zoom < 1, `${name} to shrink`)
    await until(() => widthOf(page) <= (600 - 36) * 1.02, `${name} page to fit 600 px`)
    expect(widthOf(page)).toBeLessThanOrEqual((600 - 36) * 1.02)
    expect(stage.scrollWidth).toBeLessThanOrEqual(stage.clientWidth)

    stage.style.width = '1100px'
    await until(() => viewer!.getState().zoom === 1, `${name} to return to 1`)
    await until(() => Math.abs(widthOf(page) / base - 1) < 0.03, `${name} page back at 100%`)
    await stableWidth(page) // and it stays there: no late raster moves it again
    expect(Math.abs(widthOf(page) / base - 1)).toBeLessThan(0.03)
  })

  it('a manual zoom stops re-fitting on resize', async () => {
    const { stage, host } = mount(1100)
    viewer = createViewer({ host, scrollElement: stage, pagination: true, initialZoom: 'auto' })
    await viewer.load(url)
    await settle(600)
    viewer.setZoom(1.5)
    stage.style.width = '600px'
    await settle(600)
    expect(viewer.getState().zoom).toBe(1.5)
    stage.style.width = '1100px'
    await settle(400)
    expect(viewer.getState().zoom).toBe(1.5)
  })
})

describe('zoom changing while a PDF re-raster is in flight', () => {
  it('returning to 100% at the very moment the shrink re-raster starts still ends at 100%', async () => {
    const { stage, host } = mount(1100)
    viewer = createViewer({ host, scrollElement: stage, pagination: true, initialZoom: 1 })
    await viewer.load(pdfUrl)
    const page = pageEl(host, '.odv-pdf-page')
    await settle()
    const base = widthOf(page)
    const inlineWidth = page.style.width

    // The renderer resizes every page box the moment a re-raster starts (the render itself is still to come):
    // zoom back to 100% right then, deterministically inside the window where it is in flight.
    let started = false
    const watch = new MutationObserver(() => {
      if (started || page.style.width === inlineWidth) return
      started = true
      viewer!.setZoom(1)
    })
    watch.observe(page, { attributes: true, attributeFilter: ['style'] })
    viewer.setZoom(0.6)
    await until(() => started, 'the 60% re-raster to start')
    watch.disconnect()
    expect(viewer.getState().zoom).toBe(1)

    // Whatever order things finish in, the page has to come back to the size the zoom says.
    await until(() => Math.abs(widthOf(page) / base - 1) < 0.03, 'the page back at 100%', 10_000)
    await settled(host)
    expect(Math.abs(widthOf(page) / base - 1)).toBeLessThan(0.03)
    expect(viewer.getState().zoom).toBe(1)
  })
})

describe('fit across documents and rotation', () => {
  it('a wide document fits, then a narrow image on the same viewer returns to 100%', async () => {
    const { stage, host } = mount(500)
    viewer = createViewer({ host, scrollElement: stage, pagination: true, initialZoom: 'auto' })
    await viewer.load(pdfUrl)
    await settle(500)
    expect(viewer.getState().zoom).toBeLessThan(1)
    viewer.setZoom(0.4) // even a manual zoom must not carry over
    const c = document.createElement('canvas')
    c.width = 300
    c.height = 200
    const blob: Blob = await new Promise((res) => c.toBlob((b) => res(b!), 'image/png'))
    await viewer.load(new Uint8Array(await blob.arrayBuffer()), { type: 'image' })
    expect(viewer.getState().zoom).toBe(1)
    expect(widthOf(host.querySelector('img')!)).toBeCloseTo(300, 0)
  })

  it('re-fits after rotating a page that no longer fits', async () => {
    const { stage, host } = mount(1400)
    viewer = createViewer({ host, scrollElement: stage, pagination: true, initialZoom: 'auto' })
    await viewer.load(pdfUrl)
    const page = pageEl(host, '.odv-pdf-page')
    await settle(600)
    const r = page.getBoundingClientRect()
    expect(r.height).toBeGreaterThan(r.width)
    // A viewer where the portrait page fits but the landscape one does not.
    const avail = Math.round((r.width + r.height) / 2)
    stage.style.width = `${avail + 36}px`
    await settle(500)
    expect(viewer.getState().zoom).toBe(1)

    viewer.rotate(90)
    await until(() => viewer!.getState().zoom < 1, 'refit after rotate')
    await settle(800)
    expect(widthOf(page)).toBeLessThanOrEqual(avail * 1.02)
    expect(stage.scrollWidth).toBeLessThanOrEqual(stage.clientWidth)

    viewer.rotate(-90)
    await until(() => viewer!.getState().zoom === 1, 'back to 100% after rotating back')
  })
})
