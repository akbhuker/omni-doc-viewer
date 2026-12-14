import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createFakeRenderDocument } from '../helpers/fake-render'

const printSpy = vi.hoisted(() => vi.fn())
vi.mock('../../src/core/viewer/print', () => ({ printDocument: printSpy }))

const fake = createFakeRenderDocument({ pages: 3, width: 800, height: 1000 })
vi.mock('../../src/core/render', () => ({
  renderDocument: (...args: unknown[]) => (fake.impl as any)(...args),
}))

import { createViewer } from '../../src/core/viewer/controller'
import { resolveWatermark, watermarkTile, createWatermarkLayer } from '../../src/core/viewer/watermark'
import type { ViewerController } from '../../src/core/viewer/types'

const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46])
let viewer: ViewerController | undefined
let host: HTMLElement

beforeEach(() => {
  fake.impl.mockClear()
  printSpy.mockClear()
  host = document.createElement('div')
  document.body.appendChild(host)
})
afterEach(() => {
  viewer?.destroy()
  viewer = undefined
  host.remove()
})

const layers = (root: ParentNode = host) => Array.from(root.querySelectorAll<HTMLElement>('[data-odv-watermark]'))
const decodedTile = (el: HTMLElement): string => {
  const m = /url\("data:image\/svg\+xml,([^"]*)"\)/.exec(el.style.backgroundImage)
  return decodeURIComponent(m![1]!)
}
const tick = () => new Promise((r) => setTimeout(r, 0))

describe('resolveWatermark', () => {
  it('applies defaults and accepts a plain string', () => {
    expect(resolveWatermark('Draft')).toEqual({
      text: 'Draft',
      opacity: 0.15,
      color: '#000000',
      fontSize: 24,
      rotation: -30,
      gap: 100,
    })
  })

  it('clamps and falls back on bad numbers', () => {
    const w = resolveWatermark({ text: 'x', opacity: 5, fontSize: Number.NaN, rotation: Infinity, gap: -3, color: '  red ' })!
    expect(w).toMatchObject({ opacity: 1, fontSize: 24, rotation: -30, gap: 0, color: 'red' })
  })

  it('returns null for nothing to draw', () => {
    expect(resolveWatermark(undefined)).toBeNull()
    expect(resolveWatermark('   ')).toBeNull()
    expect(resolveWatermark({ text: '' })).toBeNull()
  })
})

describe('watermark tile', () => {
  it('escapes markup in the text and the colour, and percent-encodes the URL', () => {
    const wm = resolveWatermark({ text: `<script>alert("x")</script> & 'q' (a)`, color: `red" onload="alert(1)` })!
    const { url } = watermarkTile(wm)
    expect(url).toMatch(/^data:image\/svg\+xml,[A-Za-z0-9%._~-]*$/) // nothing but percent-encoded bytes
    const svg = decodeURIComponent(url.slice('data:image/svg+xml,'.length))
    expect(svg).not.toContain('<script')
    expect(svg).toContain('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &apos;q&apos; (a)')
    expect(svg).toContain('fill="red&quot; onload=&quot;alert(1)"')
    const doc = new DOMParser().parseFromString(svg, 'image/svg+xml')
    expect(doc.querySelector('parsererror')).toBeNull()
    expect(doc.querySelectorAll('*')).toHaveLength(2) // svg + text, nothing injected
  })

  it('makes the cell big enough for the rotated text plus the gap', () => {
    const flat = watermarkTile(resolveWatermark({ text: 'CONFIDENTIAL', rotation: 0, gap: 0 })!)
    const tilted = watermarkTile(resolveWatermark({ text: 'CONFIDENTIAL', rotation: -45, gap: 0 })!)
    expect(tilted.height).toBeGreaterThan(flat.height)
    const gapped = watermarkTile(resolveWatermark({ text: 'CONFIDENTIAL', rotation: 0, gap: 50 })!)
    expect(gapped.width).toBe(flat.width + 50)
  })

  it('builds an inert, aria-hidden overlay with no text node', () => {
    const layer = createWatermarkLayer(resolveWatermark('SECRET')!, 2)
    expect(layer.getAttribute('aria-hidden')).toBe('true')
    expect(layer.style.pointerEvents).toBe('none')
    expect(layer.textContent).toBe('')
    expect(layer.childNodes).toHaveLength(0)
    expect(decodedTile(layer)).toContain('>SECRET</text>')
    const tile = watermarkTile(resolveWatermark('SECRET')!)
    expect(layer.style.backgroundSize).toBe(`${tile.width * 2}px ${tile.height * 2}px`)
  })
})

describe('createViewer watermark', () => {
  it('overlays every page, leaving the host text alone', async () => {
    viewer = createViewer({ host, watermark: 'CONFIDENTIAL' })
    await viewer.load(bytes, { type: 'pdf' })
    const pages = viewer.getResult()!.pages!
    expect(layers()).toHaveLength(3)
    for (const p of pages) {
      expect(layers(p)).toHaveLength(1)
      expect(p.style.position).toBe('relative')
    }
    expect(host.textContent).not.toContain('CONFIDENTIAL')
  })

  it('puts the overlay back when a renderer rebuilds a page (PDF virtualization)', async () => {
    viewer = createViewer({ host, watermark: 'X' })
    await viewer.load(bytes, { type: 'pdf' })
    const page = viewer.getResult()!.pages![1]!
    page.replaceChildren(document.createElement('canvas'))
    expect(layers(page)).toHaveLength(0)
    await tick()
    expect(layers(page)).toHaveLength(1)
    page.replaceChildren()
    await tick()
    expect(layers(page)).toHaveLength(1)
  })

  it('keeps the overlay hardened: inline important, top z-index, a replaced element, last in its page', async () => {
    viewer = createViewer({ host, watermark: 'X' })
    await viewer.load(bytes, { type: 'pdf' })
    const page = viewer.getResult()!.pages![0]!
    const layer = layers(page)[0]!
    expect(layer.tagName).toBe('IMG') // no ::before / ::after is generated for a replaced element
    for (const prop of ['all', 'display', 'position', 'z-index', 'width', 'height', 'pointer-events', 'background-image']) {
      expect(layer.style.getPropertyPriority(prop), prop).toBe('important')
    }
    expect(layer.style.getPropertyValue('z-index')).toBe('2147483647')
    // The page is its own stacking context (so that z-index stays inside it) and wins no pseudo-element contest.
    expect(page.style.getPropertyValue('isolation')).toBe('isolate')
    expect(page.hasAttribute('data-odv-watermark-host')).toBe(true)
    expect(host.hasAttribute('data-odv-watermark-host')).toBe(true) // everything above the page, up to the host

    // Something added after it moves it back to the end; so does a change to it.
    const late = document.createElement('div')
    page.appendChild(late)
    layer.setAttribute('style', 'display:none')
    layer.removeAttribute('aria-hidden')
    await tick()
    expect(page.lastElementChild).toBe(layer)
    expect(layer.style.getPropertyValue('display')).toBe('block')
    expect(layer.getAttribute('aria-hidden')).toBe('true')
  })

  it('gives the page back as it was: position, isolation, marks', async () => {
    viewer = createViewer({ host })
    await viewer.load(bytes, { type: 'pdf' })
    const page = viewer.getResult()!.pages![0]!
    page.style.isolation = 'auto'
    viewer.setWatermark('ONE')
    expect(page.style.getPropertyValue('isolation')).toBe('isolate')
    viewer.setWatermark(undefined)
    expect(page.style.getPropertyValue('isolation')).toBe('auto')
    expect(page.style.position).toBe('')
    expect(page.hasAttribute('data-odv-watermark-host')).toBe(false)
    expect(host.hasAttribute('data-odv-watermark-host')).toBe(false)
  })

  it('overlays the whole host for page-less formats and parents of void pages', async () => {
    fake.impl.mockImplementationOnce(async (o) => {
      o.container.replaceChildren()
      const pre = document.createElement('pre')
      pre.textContent = 'hello'
      o.container.appendChild(pre)
      return { type: 'text', meta: { type: 'text' }, destroy: vi.fn() }
    })
    viewer = createViewer({ host, watermark: 'X' })
    await viewer.load(bytes, { type: 'text' })
    expect(layers()).toHaveLength(1)
    expect(layers()[0]!.parentElement).toBe(host)
    expect(host.style.position).toBe('relative')

    fake.impl.mockImplementationOnce(async (o) => {
      o.container.replaceChildren()
      const wrap = document.createElement('div')
      const img = document.createElement('img')
      wrap.appendChild(img)
      o.container.appendChild(wrap)
      return { type: 'image', meta: { type: 'image' }, pages: [img], destroy: vi.fn() }
    })
    await viewer.load(bytes, { type: 'image' })
    expect(layers()).toHaveLength(1)
    expect(layers()[0]!.parentElement!.tagName).toBe('DIV')
    expect(layers()[0]!.parentElement).not.toBe(host)
  })

  it('setWatermark adds, changes and removes the overlay in place', async () => {
    viewer = createViewer({ host })
    await viewer.load(bytes, { type: 'pdf' })
    expect(layers()).toHaveLength(0)
    viewer.setWatermark('ONE')
    expect(layers()).toHaveLength(3)
    expect(decodedTile(layers()[0]!)).toContain('>ONE</text>')
    viewer.setWatermark({ text: 'TWO', fontSize: 40 })
    expect(layers()).toHaveLength(3)
    expect(decodedTile(layers()[0]!)).toContain('>TWO</text>')
    const page = viewer.getResult()!.pages![0]!
    viewer.setWatermark(undefined)
    expect(layers()).toHaveLength(0)
    expect(page.style.position).toBe('') // we only borrowed it
    expect(fake.impl).toHaveBeenCalledTimes(1) // no reload
  })

  it('survives a reload', async () => {
    viewer = createViewer({ host, watermark: 'BASE' })
    await viewer.load(bytes, { type: 'pdf' })
    await viewer.reload()
    expect(layers()).toHaveLength(3)
    expect(decodedTile(layers()[0]!)).toContain('>BASE</text>')
  })

  it('scales with the renderer native zoom', async () => {
    vi.useFakeTimers()
    try {
      let scaleResolve!: () => void
      const setScale = vi.fn(() => new Promise<void>((r) => (scaleResolve = r)))
      fake.impl.mockImplementationOnce(async (o) => {
        o.container.replaceChildren()
        const el = document.createElement('div')
        o.container.appendChild(el)
        return { type: 'pdf', meta: { type: 'pdf', pageCount: 1 }, pages: [el], destroy: vi.fn(), setScale }
      })
      viewer = createViewer({ host, watermark: 'X' })
      await viewer.load(bytes, { type: 'pdf' })
      const tile = watermarkTile(resolveWatermark('X')!)
      const layer = layers()[0]!
      expect(layer.style.backgroundSize).toBe(`${tile.width}px ${tile.height}px`)
      viewer.setZoom(2)
      await vi.advanceTimersByTimeAsync(200)
      expect(setScale).toHaveBeenCalled()
      expect(layer.style.backgroundSize).toBe(`${tile.width * 2}px ${tile.height * 2}px`)
      scaleResolve()
      await vi.advanceTimersByTimeAsync(0)
      expect(layer.style.backgroundSize).toBe(`${tile.width * 2}px ${tile.height * 2}px`)
    } finally {
      vi.useRealTimers()
    }
  })

  it('is removed on destroy', async () => {
    viewer = createViewer({ host, watermark: 'X' })
    await viewer.load(bytes, { type: 'pdf' })
    viewer.destroy()
    expect(layers()).toHaveLength(0)
  })

  it('passes the resolved watermark and page rasterizer to print', async () => {
    const renderPageImage = vi.fn()
    fake.impl.mockImplementationOnce(async (o) => {
      o.container.replaceChildren()
      const el = document.createElement('div')
      o.container.appendChild(el)
      return { type: 'pdf', meta: { type: 'pdf', pageCount: 1 }, pages: [el], destroy: vi.fn(), renderPageImage }
    })
    viewer = createViewer({ host, watermark: { text: 'P', opacity: 0.3 } })
    await viewer.load(bytes, { type: 'pdf' })
    viewer.print()
    const arg = printSpy.mock.calls[0]![0]
    expect(arg.watermark).toMatchObject({ text: 'P', opacity: 0.3 })
    expect(arg.pageCount).toBe(1)
    await arg.renderPageImage(1, { dpi: 150 })
    expect(renderPageImage).toHaveBeenCalledWith(1, { dpi: 150 })
  })
})
