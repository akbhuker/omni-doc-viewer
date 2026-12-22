/**
 * Watermark with real renderers: it paints, stays put through zoom / rotation /
 * PDF virtualization / mode switches, is inert, and is part of what gets printed.
 */
import { describe, it, expect, afterEach } from 'vitest'
import { createViewer } from '../../src/core'
import type { ViewerController } from '../../src/core'
import { createWatermarkLayer, resolveWatermark, watermarkTile } from '../../src/core/viewer/watermark'
import sampleUrl from '../../demo/public/samples/sample.pdf?url'
import manyUrl from '../fixtures/generated/many-pages.pdf?url'
import docxUrl from '../../demo/public/samples/sample.docx?url'
import pptxUrl from '../../demo/public/samples/sample.pptx?url'
import mdUrl from '../../demo/public/samples/sample.md?url'
import txtUrl from '../../demo/public/samples/sample.txt?url'
import xlsxUrl from '../../demo/public/samples/sample.xlsx?url'
import csvUrl from '../../demo/public/samples/sample.csv?url'

let viewer: ViewerController | undefined
let root: HTMLDivElement | undefined
afterEach(() => {
  viewer?.destroy()
  viewer = undefined
  root?.remove()
  root = undefined
  document.querySelectorAll('iframe').forEach((f) => f.remove())
})

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function until(cond: () => boolean, what = 'condition', timeout = 60_000): Promise<void> {
  const start = performance.now()
  while (!cond()) {
    if (performance.now() - start > timeout) throw new Error(`timeout waiting for ${what}`)
    await sleep(40)
  }
}

interface Opts {
  watermark?: Parameters<typeof createViewer>[0]['watermark']
  mode?: 'paged' | 'continuous'
}
async function open(url: string, opts: Opts = {}): Promise<{ v: ViewerController; host: HTMLElement; stage: HTMLElement }> {
  viewer?.destroy()
  root?.remove()
  root = document.createElement('div')
  root.innerHTML = '<div id="stage" style="width:800px;height:600px;overflow:auto;scroll-behavior:auto"><div id="host"></div></div>'
  document.body.appendChild(root)
  const host = root.querySelector<HTMLElement>('#host')!
  const stage = root.querySelector<HTMLElement>('#stage')!
  viewer = createViewer({
    host,
    scrollElement: stage,
    pagination: true,
    initialViewMode: opts.mode ?? 'paged',
    watermark: opts.watermark ?? 'CONFIDENTIAL',
  })
  await viewer.load(url)
  return { v: viewer, host, stage }
}

const layersIn = (el: ParentNode) => Array.from(el.querySelectorAll<HTMLElement>(':scope > [data-odv-watermark]'))
const rectOf = (el: Element) => {
  const r = el.getBoundingClientRect()
  return { x: r.left, y: r.top, w: r.width, h: r.height }
}
const sameBox = (a: Element, b: Element) => {
  const x = rectOf(a)
  const y = rectOf(b)
  return ['x', 'y', 'w', 'h'].every((k) => Math.abs((x as any)[k] - (y as any)[k]) < 1.5)
}

/** Draw an <img> and report whether any pixel is not fully transparent / not white. */
async function hasInk(img: HTMLImageElement, opaque = false): Promise<boolean> {
  await img.decode()
  const c = document.createElement('canvas')
  c.width = img.naturalWidth
  c.height = img.naturalHeight
  const ctx = c.getContext('2d')!
  ctx.drawImage(img, 0, 0)
  const d = ctx.getImageData(0, 0, c.width, c.height).data
  for (let i = 0; i < d.length; i += 4) {
    if (opaque ? d[i]! < 128 || d[i + 1]! < 128 || d[i + 2]! < 128 : d[i + 3]! > 0) return true
  }
  return false
}
const tileImage = async (layer: HTMLElement): Promise<HTMLImageElement> => {
  const url = /url\("([^"]+)"\)/.exec(getComputedStyle(layer).backgroundImage)![1]!
  const img = new Image()
  img.src = url
  await img.decode()
  return img
}

/** Computed `user-select`; Safari has only the prefixed property. */
const userSelectOf = (el: Element): string | undefined => {
  const cs = getComputedStyle(el) as CSSStyleDeclaration & { webkitUserSelect?: string }
  return cs.userSelect ?? cs.webkitUserSelect
}

describe('watermark: paints and stays inert', () => {
  it('is inert on its own, where the stylesheet does not reach (a shadow root), in every engine', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const shadow = host.attachShadow({ mode: 'open' })
    const layer = createWatermarkLayer(resolveWatermark('DRAFT')!)
    shadow.appendChild(layer)
    try {
      expect(getComputedStyle(layer).pointerEvents).toBe('none')
      expect(userSelectOf(layer)).toBe('none') // Safari only honours the -webkit- prefixed inline property
    } finally {
      host.remove()
    }
  })

  it('pdf: one overlay per page, the size of the page, with real ink, that cannot be hit, selected or found', async () => {
    const { v, host } = await open(sampleUrl)
    await until(() => host.querySelectorAll('.textLayer span').length > 0, 'text layer')
    const page = host.querySelector<HTMLElement>('.odv-pdf-page')!
    const [layer] = layersIn(page)
    expect(layersIn(page)).toHaveLength(1)
    expect(sameBox(layer!, page)).toBe(true)
    expect(layer!.getAttribute('aria-hidden')).toBe('true')
    expect(getComputedStyle(layer!).pointerEvents).toBe('none')
    expect(userSelectOf(layer!)).toBe('none')
    expect(await hasInk(await tileImage(layer!))).toBe(true)

    // Never the target of a click, even right on top of it.
    const r = layer!.getBoundingClientRect()
    expect(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)).not.toBe(layer)

    // Not in the selectable text, the search index or the extracted text.
    const sel = document.getSelection()!
    sel.selectAllChildren(host)
    expect(sel.toString()).not.toContain('CONFIDENTIAL')
    sel.removeAllRanges()
    expect(await v.search('CONFIDENTIAL')).toBe(0)
    expect(await v.getText()).not.toContain('CONFIDENTIAL')
  })

  it('treats hostile text as text: no markup, script or attribute injection', async () => {
    const evil = `</text></svg><script>window.__pwn=1</script><img src=x onerror="window.__pwn=2"> "&' (x)`
    const { host } = await open(sampleUrl, { watermark: { text: evil, color: `red" onload="window.__pwn=3` } })
    const [layer] = layersIn(host.querySelector('.odv-pdf-page')!)
    const url = /url\("([^"]+)"\)/.exec(layer!.style.backgroundImage)![1]!
    expect(url).toMatch(/^data:image\/svg\+xml,[A-Za-z0-9%._~-]*$/)
    const svg = new DOMParser().parseFromString(decodeURIComponent(url.slice(url.indexOf(',') + 1)), 'image/svg+xml')
    expect(svg.querySelector('parsererror')).toBeNull()
    expect(svg.querySelectorAll('*')).toHaveLength(2)
    expect(svg.querySelector('text')!.textContent).toBe(evil.replace(/\s+/g, ' ').trim().slice(0, 200))
    expect(svg.querySelector('text')!.getAttribute('fill')).toBe(`red" onload="window.__pwn=3`)
    expect(await hasInk(await tileImage(layer!))).toBe(true) // still a valid, drawable image
    expect((window as any).__pwn).toBeUndefined()
    expect(host.querySelector('script')).toBeNull()
  })

  it('docx, pptx: every page; markdown, text, csv, xlsx: the whole content', async () => {
    const docx = await open(docxUrl)
    const sections = Array.from(docx.host.querySelectorAll<HTMLElement>('section'))
    expect(sections.length).toBeGreaterThan(0)
    sections.forEach((s) => {
      expect(layersIn(s)).toHaveLength(1)
      expect(sameBox(layersIn(s)[0]!, s)).toBe(true)
    })

    const pptx = await open(pptxUrl)
    for (const slide of pptx.v.getResult()!.pages!) {
      expect(layersIn(slide)).toHaveLength(1)
      expect(sameBox(layersIn(slide)[0]!, slide)).toBe(true)
    }

    for (const url of [mdUrl, txtUrl, csvUrl, xlsxUrl]) {
      const { host } = await open(url)
      expect(layersIn(host), url).toHaveLength(1)
      expect(sameBox(layersIn(host)[0]!, host), url).toBe(true)
      expect(host.textContent).not.toContain('CONFIDENTIAL')
    }
  })

  it('setWatermark adds, changes and removes it live', async () => {
    const { v, host } = await open(sampleUrl, { watermark: undefined })
    // The default in open() is a watermark; start clean instead.
    v.setWatermark(undefined)
    expect(host.querySelectorAll('[data-odv-watermark]')).toHaveLength(0)
    v.setWatermark({ text: 'LIVE', opacity: 0.5, rotation: 0, color: '#c00' })
    const [layer] = layersIn(host.querySelector('.odv-pdf-page')!)
    expect(decodeURIComponent(layer!.style.backgroundImage)).toContain('>LIVE</text>')
    expect(await hasInk(await tileImage(layer!))).toBe(true)
    v.setWatermark(undefined)
    expect(host.querySelectorAll('[data-odv-watermark]')).toHaveLength(0)
  })
})

describe('watermark: follows the page through zoom, rotation, modes and virtualization', () => {
  /** Tile size as a share of the page, in the page's own CSS px (zoom-independent when it scales right). */
  const share = (layer: HTMLElement) => parseFloat(getComputedStyle(layer).backgroundSize) / layer.clientWidth

  it('scales with zoom: right away (CSS zoom) and after the native re-raster', async () => {
    const { v, host } = await open(sampleUrl)
    await until(() => host.querySelector('canvas') !== null, 'canvas')
    const page = host.querySelector<HTMLElement>('.odv-pdf-page')!
    const layer = layersIn(page)[0]!
    const base = share(layer)
    expect(base).toBeGreaterThan(0.05)

    v.setZoom(2)
    expect(Math.abs(share(layer) - base)).toBeLessThan(base * 0.01)
    const pre = host.querySelector('canvas')!.width
    await until(() => (host.querySelector('canvas')?.width ?? 0) > pre * 1.5, 'native re-raster')
    await sleep(200)
    expect(layersIn(page)).toHaveLength(1)
    expect(Math.abs(share(layersIn(page)[0]!) - base)).toBeLessThan(base * 0.01)
    expect(sameBox(layersIn(page)[0]!, page)).toBe(true)
    // And it really got bigger on screen.
    expect(layer.getBoundingClientRect().width).toBeGreaterThan(900 * 1.6)

    v.setZoom(0.6)
    await sleep(700)
    expect(Math.abs(share(layersIn(page)[0]!) - base)).toBeLessThan(base * 0.01)
  })

  it('survives rotation (pdf.js rebuilds the page)', async () => {
    const { v, host } = await open(sampleUrl)
    await until(() => host.querySelector('canvas') !== null, 'canvas')
    const page = host.querySelector<HTMLElement>('.odv-pdf-page')!
    const wBefore = page.getBoundingClientRect().width
    v.setRotation(90)
    await until(() => Math.abs(page.getBoundingClientRect().width - wBefore) > 50, 'rotated box')
    await sleep(500)
    expect(layersIn(page)).toHaveLength(1)
    expect(sameBox(layersIn(page)[0]!, page)).toBe(true)
    v.setRotation(0)
    await sleep(500)
    expect(layersIn(page)).toHaveLength(1)
  })

  it('survives paged/continuous switches', async () => {
    const { v, host } = await open(sampleUrl, { mode: 'paged' })
    v.setViewMode('continuous')
    v.setViewMode('paged')
    v.toggleViewMode()
    await sleep(300)
    expect(host.querySelectorAll('[data-odv-watermark]')).toHaveLength(1)
  })

  it('survives PDF virtualization: pages that are discarded and re-rendered keep exactly one overlay', async () => {
    const { v, host, stage } = await open(manyUrl, { mode: 'continuous' })
    const pages = Array.from(host.querySelectorAll<HTMLElement>('.odv-pdf-page'))
    expect(pages).toHaveLength(200)
    await until(() => pages[0]!.querySelector('canvas') !== null, 'first page raster')
    expect(pages[150]!.querySelector('canvas')).toBeNull() // placeholder, never rendered
    expect(host.querySelectorAll('[data-odv-watermark]')).toHaveLength(200) // yet already overlaid
    expect(layersIn(pages[150]!)).toHaveLength(1)

    // The renderer measures every page's real size in the background and re-lays the list out as it goes. A
    // smooth jump made while that is still happening can end a few pages off its target (seen in WebKit on a
    // heavily loaded machine), and the target's raster is then discarded again. So jump once sizes are final.
    let height = -1
    let stableSince = performance.now()
    await until(() => {
      if (stage.scrollHeight !== height) [height, stableSince] = [stage.scrollHeight, performance.now()]
      return performance.now() - stableSince > 1500
    }, 'page sizes to settle', 40_000)
    v.goToPage(151)
    await until(() => pages[150]!.querySelector('canvas') !== null, 'far page raster')
    await sleep(300)
    expect(layersIn(pages[150]!)).toHaveLength(1)
    expect(sameBox(layersIn(pages[150]!)[0]!, pages[150]!)).toBe(true)
    // The first page was evicted: its placeholder keeps its overlay.
    await until(() => pages[0]!.querySelector('canvas') === null, 'first page discarded')
    await sleep(100)
    expect(layersIn(pages[0]!)).toHaveLength(1)

    stage.scrollTop = 0
    await until(() => pages[0]!.querySelector('canvas') !== null, 'first page re-rendered')
    await sleep(200)
    expect(layersIn(pages[0]!)).toHaveLength(1)
    expect(host.querySelectorAll('[data-odv-watermark]')).toHaveLength(200)
  }, 90_000)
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

describe('watermark: printing', () => {
  it('docx: the print frame carries an overlay per page, styled and sized like the page', async () => {
    const { v } = await open(docxUrl)
    const out = await capturePrint(
      () => v.print(),
      (doc) => {
        const pages = Array.from(doc.querySelectorAll<HTMLElement>('section'))
        return pages.map((p) => {
          const l = p.querySelector<HTMLElement>(':scope > [data-odv-watermark]')
          const pr = p.getBoundingClientRect()
          const lr = l?.getBoundingClientRect()
          return {
            has: !!l,
            sameBox: !!lr && Math.abs(lr.width - pr.width) < 1.5 && Math.abs(lr.height - pr.height) < 1.5,
            bg: l ? getComputedStyle(l).backgroundImage.slice(0, 30) : '',
            inline: l?.getAttribute('style') ?? null,
          }
        })
      },
    )
    expect(out.length).toBeGreaterThan(0)
    out.forEach((o) => {
      expect(o.has).toBe(true)
      expect(o.sameBox).toBe(true)
      expect(o.bg).toContain('data:image/svg+xml')
      expect(o.inline).toContain('!important') // hardened inline (CSSOM), see watermark.tamper.test.ts
    })
  })

  it('csv (printed from its data): one repeating overlay the size of a sheet, outside the table', async () => {
    const { v } = await open(csvUrl)
    const out = await capturePrint(
      () => v.print(),
      (doc) => {
        const layers = Array.from(doc.querySelectorAll<HTMLElement>('[data-odv-watermark]'))
        const l = layers[0]!
        return {
          n: layers.length,
          rows: doc.querySelectorAll('tbody tr').length,
          bg: getComputedStyle(l).backgroundImage.slice(0, 30),
          position: getComputedStyle(l).position,
          inTable: !!l.closest('table'),
        }
      },
    )
    expect(out.n).toBe(1)
    expect(out.rows).toBe(4)
    expect(out.bg).toContain('data:image/svg+xml')
    expect(out.position).toBe('fixed') // repeated by the browser on every printed page
    expect(out.inTable).toBe(false)
  })

  it('pdf: printed as 150 dpi page images with the overlay, not from the original file', async () => {
    const { v } = await open(sampleUrl, { watermark: { text: 'COPY', opacity: 0.4 } })
    const tile = watermarkTile(resolveWatermark({ text: 'COPY', opacity: 0.4 })!)
    const out = await capturePrint(
      () => v.print(),
      async (doc, frame) => {
        const pages = Array.from(doc.querySelectorAll<HTMLElement>('.odv-print-pdfpage'))
        const first = pages[0]!
        const img = first.querySelector<HTMLImageElement>('img:not([data-odv-watermark])')!
        const layer = first.querySelector<HTMLElement>('[data-odv-watermark]')!
        return {
          src: frame.getAttribute('src'),
          count: pages.length,
          images: pages.every((p) => p.querySelectorAll('img:not([data-odv-watermark])').length === 1),
          layers: pages.every((p) => p.querySelectorAll('[data-odv-watermark]').length === 1),
          natural: [img.naturalWidth, img.naturalHeight],
          inked: await hasInk(img, true),
          covers: Math.abs(layer.getBoundingClientRect().width - img.getBoundingClientRect().width) < 1.5,
          bg: getComputedStyle(layer).backgroundImage.slice(0, 30),
          bgSize: getComputedStyle(layer).backgroundSize,
        }
      },
    )
    expect(out.src).toBeNull() // not the original PDF in a viewer frame
    expect(out.count).toBe(1)
    expect(out.images).toBe(true)
    expect(out.layers).toBe(true)
    // Letter-size at 150 dpi.
    expect(out.natural[0]).toBeGreaterThan(1200)
    expect(out.natural[0]).toBeLessThan(1350)
    expect(out.inked).toBe(true)
    expect(out.covers).toBe(true)
    expect(out.bg).toContain('data:image/svg+xml')
    // Tile scaled to the printed page: 96/72 per point instead of the on-screen 1.5.
    expect(parseFloat(out.bgSize)).toBeCloseTo(+(tile.width * (96 / 72 / 1.5)).toFixed(2), 1)
  })

  it('pdf without a watermark still prints the original file', async () => {
    const { v } = await open(sampleUrl, { watermark: undefined })
    v.setWatermark(undefined)
    v.print()
    await sleep(100)
    const frame = Array.from(document.querySelectorAll('iframe')).at(-1)!
    expect(frame.getAttribute('src')).toMatch(/^blob:/)
  })
})
