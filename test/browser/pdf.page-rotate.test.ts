/**
 * PDF pages that carry their own `/Rotate` (a scan stored sideways): screen, text layer, search
 * highlight, thumbnails and the print raster must all show the page the way it is meant to be read,
 * and the user's rotation adds to the page's own. Real pdf.js.
 */
import { describe, it, expect, afterEach } from 'vitest'
import { renderDocument } from '../../src/core'
import type { RenderResult } from '../../src/core'
import rotatedUrl from '../fixtures/generated/rotated-pages.pdf?url'
import sampleUrl from '../../demo/public/samples/sample.pdf?url'

type Rot = 0 | 90 | 180 | 270
type Box = { x: number; y: number; w: number; h: number }

/** The page's own /Rotate, per fixture page (1-based index - 1). */
const OWN: Rot[] = [0, 90, 180, 270]

type Rendered = RenderResult & { pages: HTMLElement[] }

let result: Rendered | undefined
let container: HTMLDivElement | undefined
afterEach(() => {
  result?.destroy()
  result = undefined
  container?.remove()
  container = undefined
})

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function until(cond: () => boolean, what: string, timeout = 15_000): Promise<void> {
  const start = performance.now()
  while (!cond()) {
    if (performance.now() - start > timeout) throw new Error(`timeout waiting for ${what}`)
    await sleep(40)
  }
}

async function open(url: string): Promise<Rendered> {
  container = document.createElement('div')
  container.style.cssText = 'width:700px;height:800px;overflow:auto'
  document.body.appendChild(container)
  result = (await renderDocument({ container, source: url, pdf: { scale: 0.5 } })) as Rendered
  await until(
    () => result!.pages.every((p) => p.querySelector('canvas') && p.querySelector('.textLayer span')),
    'every page rendered',
  )
  return result
}

/** Every page shows a freshly drawn canvas after a rotation. */
async function rotateTo(r: Rendered, deg: Rot): Promise<void> {
  const old = r.pages.map((p) => p.querySelector('canvas'))
  await r.rotate!(deg)
  await until(
    () => r.pages.every((p, i) => p.querySelector('canvas') && p.querySelector('canvas') !== old[i] && p.querySelector('.textLayer span')),
    `rotation ${deg}`,
  )
  await sleep(100)
}

/** The mark (a black square near the top-left of the content) as fractions of the unrotated page. */
const MARK: Box = { x: 36 / 612, y: (792 - 756) / 792, w: 60 / 612, h: 60 / 792 }

/** Where a rect of the page as stored ends up when it is shown turned clockwise by `deg`. */
function turned(b: Box, deg: Rot): Box {
  switch (deg) {
    case 90:
      return { x: 1 - b.y - b.h, y: b.x, w: b.h, h: b.w }
    case 180:
      return { x: 1 - b.x - b.w, y: 1 - b.y - b.h, w: b.w, h: b.h }
    case 270:
      return { x: b.y, y: 1 - b.x - b.w, w: b.h, h: b.w }
    default:
      return b
  }
}

const frac = (el: Element | Range, page: HTMLElement): Box => {
  const p = page.getBoundingClientRect()
  const r = el.getBoundingClientRect()
  return { x: (r.left - p.left) / p.width, y: (r.top - p.top) / p.height, w: r.width / p.width, h: r.height / p.height }
}

/** Share of dark pixels in the middle of a box (fractions of the canvas). */
function darkShare(canvas: HTMLCanvasElement | ImageBitmap, b: Box): number {
  const c = document.createElement('canvas')
  c.width = canvas.width
  c.height = canvas.height
  const ctx = c.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(canvas, 0, 0)
  const w = Math.max(1, Math.floor(b.w * 0.5 * c.width))
  const h = Math.max(1, Math.floor(b.h * 0.5 * c.height))
  const x = Math.floor((b.x + b.w * 0.25) * c.width)
  const y = Math.floor((b.y + b.h * 0.25) * c.height)
  const d = ctx.getImageData(x, y, w, h).data
  let dark = 0
  for (let i = 0; i < d.length; i += 4) if (d[i]! < 110 && d[i + 1]! < 110 && d[i + 2]! < 110) dark++
  return dark / (d.length / 4)
}

/** The black mark is where a page shown at `deg` has its content's top-left, and at none of the other corners. */
function expectMarkAt(canvas: HTMLCanvasElement | ImageBitmap, deg: Rot, what: string): void {
  for (const d of [0, 90, 180, 270] as Rot[]) {
    const share = darkShare(canvas, turned(MARK, d))
    if (d === deg) expect(share, `${what}: mark at the ${d} corner`).toBeGreaterThan(0.9)
    else expect(share, `${what}: no mark at the ${d} corner`).toBeLessThan(0.1)
  }
}

const turn = (own: Rot, user: Rot): Rot => (((own + user) % 360) as Rot)
const landscape = (deg: Rot) => deg % 180 !== 0

describe('PDF pages with their own /Rotate', () => {
  it('sizes each page box and canvas to the shown orientation, and draws the content turned', async () => {
    const r = await open(rotatedUrl)
    r.pages.forEach((page, i) => {
      const box = page.getBoundingClientRect()
      const canvas = page.querySelector('canvas')!
      expect(box.width > box.height, `page ${i + 1} box is landscape`).toBe(landscape(OWN[i]!))
      expect(canvas.width > canvas.height, `page ${i + 1} canvas is landscape`).toBe(landscape(OWN[i]!))
      expect(Math.abs(box.width / box.height - canvas.width / canvas.height)).toBeLessThan(0.02)
      expectMarkAt(canvas, OWN[i]!, `page ${i + 1}`)
    })
  })

  it('puts each text-layer span over the glyphs it describes', async () => {
    const r = await open(rotatedUrl)
    r.pages.forEach((page, i) => {
      const span = Array.from(page.querySelectorAll<HTMLElement>('.textLayer span')).find((s) =>
        s.textContent?.includes(`Rotated fixture page ${i + 1}`),
      )!
      expect(span, `span on page ${i + 1}`).toBeTruthy()
      const box = frac(span, page)
      // The line runs along the page's stored top edge: across an upright page, down a sideways one.
      expect(box.w > box.h, `page ${i + 1} text runs ${landscape(OWN[i]!) ? 'down' : 'across'}`).toBe(!landscape(OWN[i]!))
      const canvas = page.querySelector('canvas')!
      const inner: Box = { x: box.x + box.w * 0.1, y: box.y + box.h * 0.1, w: box.w * 0.8, h: box.h * 0.8 }
      const probe = document.createElement('canvas')
      probe.width = canvas.width
      probe.height = canvas.height
      const ctx = probe.getContext('2d', { willReadFrequently: true })!
      ctx.drawImage(canvas, 0, 0)
      const d = ctx.getImageData(
        Math.floor(inner.x * probe.width),
        Math.floor(inner.y * probe.height),
        Math.max(1, Math.floor(inner.w * probe.width)),
        Math.max(1, Math.floor(inner.h * probe.height)),
      ).data
      let dark = 0
      for (let k = 0; k < d.length; k += 4) if (d[k]! < 110 && d[k + 1]! < 110 && d[k + 2]! < 110) dark++
      expect(dark, `dark pixels under the span of page ${i + 1}`).toBeGreaterThan(20)
    })
  })

  it('adds the user rotation to the page own rotation', async () => {
    const r = await open(rotatedUrl)
    for (const user of [90, 180, 270] as Rot[]) {
      await rotateTo(r, user)
      r.pages.forEach((page, i) => {
        const eff = turn(OWN[i]!, user)
        const box = page.getBoundingClientRect()
        const canvas = page.querySelector('canvas')!
        expect(box.width > box.height, `page ${i + 1} at +${user}`).toBe(landscape(eff))
        expect(canvas.width > canvas.height).toBe(landscape(eff))
        expectMarkAt(canvas, eff, `page ${i + 1} at +${user}`)
        expect(page.querySelector('.textLayer')!.getAttribute('data-main-rotation')).toBe(String(eff))
      })
    }
    await rotateTo(r, 0)
    expectMarkAt(r.pages[1]!.querySelector('canvas')!, 90, 'back to the page own rotation')
  })

  it('draws thumbnails the same way up as the pages', async () => {
    const r = await open(rotatedUrl)
    for (const user of [0, 90] as Rot[]) {
      if (user) await rotateTo(r, user)
      for (let i = 0; i < OWN.length; i++) {
        const eff = turn(OWN[i]!, user)
        const el = await r.thumbnails!.render(i, { width: 120 })
        const canvas = el.querySelector('canvas')!
        expect(canvas.width > canvas.height, `thumbnail ${i + 1} at +${user}`).toBe(landscape(eff))
        expectMarkAt(canvas, eff, `thumbnail ${i + 1} at +${user}`)
      }
    }
  })

  it('rasterizes the print image the way the screen shows the page', async () => {
    const r = await open(rotatedUrl)
    for (const user of [0, 90] as Rot[]) {
      if (user) await rotateTo(r, user)
      for (let i = 0; i < OWN.length; i++) {
        const eff = turn(OWN[i]!, user)
        const { blob, width, height } = await r.renderPageImage!(i + 1, { dpi: 36 })
        expect(width > height, `print image ${i + 1} at +${user}`).toBe(landscape(eff))
        const bitmap = await createImageBitmap(blob)
        expect(bitmap.width > bitmap.height).toBe(landscape(eff))
        expectMarkAt(bitmap, eff, `print image ${i + 1} at +${user}`)
        bitmap.close()
      }
    }
  })

  it('lands the search highlight on the text of a sideways page', async () => {
    const r = await open(rotatedUrl)
    for (const user of [0, 90] as Rot[]) {
      if (user) await rotateTo(r, user)
      const found = await r.search!.search('fixture page 2')
      expect(found.total).toBe(1)
      await r.search!.select(0)
      await until(() => !!(CSS as any).highlights?.get('odv-search-active'), 'active highlight')
      const range = Array.from((CSS as any).highlights.get('odv-search-active') as Iterable<Range>)[0]!
      const page = r.pages[1]!
      const mark = frac(range, page)
      const eff = turn(90, user)
      expect(mark.w > mark.h, `highlight on page 2 at +${user}`).toBe(!landscape(eff))
      const canvas = page.querySelector('canvas')!
      const share = darkShare(canvas, { x: mark.x, y: mark.y, w: mark.w, h: mark.h })
      expect(share, 'glyphs under the highlight').toBeGreaterThan(0.05)
      r.search!.clear()
    }
  })
})

describe('PDF pages without /Rotate', () => {
  it('stay upright and Letter-shaped', async () => {
    container = document.createElement('div')
    container.style.cssText = 'width:700px;height:800px;overflow:auto'
    document.body.appendChild(container)
    result = (await renderDocument({ container, source: sampleUrl })) as Rendered
    await until(() => !!result!.pages[0]!.querySelector('canvas'), 'canvas')
    const canvas = result.pages[0]!.querySelector('canvas')!
    expect(canvas.height).toBeGreaterThan(canvas.width)
    expect(Math.abs(canvas.width / canvas.height - 612 / 792)).toBeLessThan(0.01)
    const { width, height } = await result.renderPageImage!(1, { dpi: 72 })
    expect(Math.abs(width / height - 612 / 792)).toBeLessThan(0.01)
  })
})
