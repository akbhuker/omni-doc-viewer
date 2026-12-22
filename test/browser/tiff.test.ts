import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import { renderDocument } from '../../src/core'
import type { RenderResult } from '../../src/core'
import { makeTiff, type TiffPageSpec } from '../helpers/tiff-fixtures'
import sampleUrl from '../../demo/public/samples/sample.tiff?url'

let result: RenderResult | undefined
let scroller: HTMLDivElement
let host: HTMLDivElement

beforeEach(() => {
  scroller = document.createElement('div')
  scroller.style.cssText = 'width:600px;height:500px;overflow-y:auto'
  host = document.createElement('div')
  scroller.appendChild(host)
  document.body.appendChild(scroller)
})
afterEach(() => {
  result?.destroy()
  result = undefined
  scroller.remove()
})

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function until(cond: () => boolean, timeout = 60_000): Promise<void> {
  const start = performance.now()
  while (!cond()) {
    if (performance.now() - start > timeout) throw new Error('Timed out')
    await wait(30)
  }
}
const open = (pages: TiffPageSpec[], opts?: { bigEndian?: boolean }) =>
  renderDocument({ container: host, source: new File([makeTiff(pages, opts).slice()], 'scan.tiff') })

/** RGBA of the canvas centre pixel. */
function centre(canvas: HTMLCanvasElement): number[] {
  const ctx = canvas.getContext('2d')!
  return Array.from(ctx.getImageData(canvas.width >> 1, canvas.height >> 1, 1, 1).data)
}

describe('tiff in a real browser', () => {
  it('decodes rgb, gray, bilevel, cmyk and PackBits pages to the right colours (both byte orders)', async () => {
    for (const bigEndian of [false, true]) {
      result = await open(
        [
          { width: 32, height: 24, fill: [255, 0, 0] },
          { width: 32, height: 24, mode: 'gray', fill: [100] },
          { width: 32, height: 24, mode: 'bilevel', fill: [1] }, // black
          { width: 32, height: 24, mode: 'bilevel', fill: [0] }, // white
          { width: 32, height: 24, mode: 'cmyk', fill: [0, 0, 0, 255] },
          { width: 32, height: 24, fill: [0, 0, 255], compression: 32773 },
        ],
        { bigEndian },
      )
      host.style.zoom = '0.05' // everything is "near" the viewport: decode them all
      scroller.style.height = '20000px'
      await until(() => host.querySelectorAll('canvas').length === 6)
      const colours = Array.from(host.querySelectorAll('canvas')).map(centre)
      expect(colours[0]).toEqual([255, 0, 0, 255])
      expect(colours[1]).toEqual([100, 100, 100, 255])
      expect(colours[2]!.slice(0, 3)).toEqual([0, 0, 0])
      expect(colours[3]!.slice(0, 3)).toEqual([255, 255, 255])
      expect(colours[4]!.slice(0, 3).every((v) => v < 40)).toBe(true)
      expect(colours[5]).toEqual([0, 0, 255, 255])
      result.destroy()
      result = undefined
      host.style.zoom = ''
    }
  })

  it('decodes a 200-page fax lazily and frees pages that scrolled far away', async () => {
    const pages: TiffPageSpec[] = Array.from({ length: 200 }, (_, i) => ({
      width: 432,
      height: 286,
      mode: 'bilevel',
      xres: 204,
      yres: 98,
      resUnit: 2,
      fill: [i % 2],
    }))
    result = await open(pages)
    expect(result.meta.pageCount).toBe(200)
    expect(result.pages).toHaveLength(200)
    // Fax pixels are twice as tall as wide: the box is ~1.5:1 portrait-ish, not 432:286.
    const first = result.pages![0]!
    const r = first.getBoundingClientRect()
    expect(r.width / r.height).toBeCloseTo((432 * 98) / (286 * 204), 2)

    await until(() => host.querySelector('canvas') !== null)
    await wait(300)
    const decoded = () => host.querySelectorAll('canvas').length
    expect(decoded()).toBeGreaterThan(0)
    expect(decoded()).toBeLessThan(40)

    // Jump to the end: the first pages are released, the last ones decoded.
    scroller.scrollTop = scroller.scrollHeight
    await until(() => result!.pages![199]!.querySelector('canvas') !== null)
    await until(() => result!.pages![0]!.querySelector('canvas') === null)
    expect(decoded()).toBeLessThan(40)
  })

  it('decodes pages that were hidden for pagination when they are shown', async () => {
    result = await open([{ width: 20, height: 20, fill: [0, 255, 0] }, { width: 20, height: 20, fill: [255, 0, 255] }])
    const [a, b] = result.pages!
    b!.style.display = 'none'
    await until(() => a!.querySelector('canvas') !== null)
    expect(b!.querySelector('canvas')).toBeNull()
    a!.style.display = 'none'
    b!.style.display = ''
    await until(() => b!.querySelector('canvas') !== null)
    expect(centre(b!.querySelector('canvas')!)).toEqual([255, 0, 255, 255])
    await until(() => a!.querySelector('canvas') === null)
  })

  it('applies the EXIF orientation', async () => {
    result = await open([{ width: 40, height: 20, orientation: 6 }])
    await until(() => host.querySelector('canvas') !== null)
    const c = host.querySelector('canvas')!
    expect([c.width, c.height]).toEqual([20, 40])
  })

  it('prints every page as an image, including the ones that were never shown', async () => {
    result = await open(Array.from({ length: 5 }, (_, i) => ({ width: 30, height: 20, fill: [i * 40, 0, 0] })))
    await result.preparePrint!() // the pages are decoded in the worker, and getPrintHtml is synchronous
    const html = result.getPrintHtml!()
    const doc = new DOMParser().parseFromString(html, 'text/html')
    const imgs = Array.from(doc.querySelectorAll('img'))
    expect(imgs).toHaveLength(5)
    expect(imgs.every((i) => i.src.startsWith('data:image/png;base64,'))).toBe(true)
    // Printing must not leave decoded pages behind.
    expect(doc.querySelector('script')).toBeNull()
  })

  it('renders a thumbnail with the corrected aspect', async () => {
    result = await open([{ width: 432, height: 286, mode: 'bilevel', xres: 204, yres: 98, fill: [1] }])
    const el = await result.thumbnails!.render(0, { width: 100 })
    const c = el.querySelector('canvas')!
    expect(c.width / c.height).toBeCloseTo((432 * 98) / (286 * 204), 1)
    expect(centre(c).slice(0, 3)).toEqual([0, 0, 0])
  })

  it('shows a message instead of throwing for a page that cannot be decoded', async () => {
    result = await open([{ width: 20, height: 20, extra: [[259, 3, 1, 34712]] }])
    await until(() => host.querySelector('.odv-tiff-error') !== null)
  })

  it('decodes the Deflate-compressed demo sample (colour bands, and a fax page whose ring is circular once corrected)', async () => {
    result = await renderDocument({ container: host, source: sampleUrl })
    expect(result.meta.pageCount).toBe(3)
    host.style.zoom = '0.05'
    scroller.style.height = '20000px'
    await until(() => host.querySelectorAll('canvas').length === 3)
    const [gradient, checker, fax] = Array.from(host.querySelectorAll('canvas'))
    expect(centre(gradient!).slice(2, 3)[0]).toBe(160)
    expect(Array.from(gradient!.getContext('2d')!.getImageData(0, 0, 1, 1).data)).toEqual([0, 0, 160, 255])
    expect(Array.from(checker!.getContext('2d')!.getImageData(0, 0, 1, 1).data.slice(0, 3))).toEqual([240, 244, 252])
    // The vertical bar of the ring is black at the centre top; the middle of the ring is white.
    const f = fax!.getContext('2d')!
    expect(Array.from(f.getImageData(fax!.width >> 1, fax!.height >> 2, 1, 1).data.slice(0, 3))).toEqual([0, 0, 0])
    expect(Array.from(f.getImageData(fax!.width >> 2, fax!.height >> 1, 1, 1).data.slice(0, 3))).toEqual([255, 255, 255])
    const box = result.pages![2]!.getBoundingClientRect()
    expect(box.width / box.height).toBeCloseTo((816 * 98) / (392 * 204), 2)
  })
})
