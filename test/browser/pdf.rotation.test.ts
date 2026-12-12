/**
 * Rotated PDF pages: the text layer, search highlights, link layer and
 * selection rects must stay on the glyphs they belong to (real pdf.js, Chrome).
 */
import { describe, it, expect, afterEach } from 'vitest'
import { createViewer } from '../../src/core'
import type { ViewerController } from '../../src/core'
import sampleUrl from '../../demo/public/samples/sample.pdf?url'
import linksUrl from '../fixtures/generated/links.pdf?url'

type Rot = 0 | 90 | 180 | 270
type Box = { x: number; y: number; w: number; h: number }

let viewer: ViewerController | undefined
let root: HTMLDivElement | undefined
afterEach(() => {
  document.getSelection()?.removeAllRanges()
  viewer?.destroy()
  viewer = undefined
  root?.remove()
  root = undefined
})

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function until(cond: () => boolean, what: string, timeout = 15_000): Promise<void> {
  const start = performance.now()
  while (!cond()) {
    if (performance.now() - start > timeout) throw new Error(`timeout waiting for ${what}`)
    await sleep(40)
  }
}

async function open(url: string): Promise<{ v: ViewerController; host: HTMLElement; page: HTMLElement }> {
  root = document.createElement('div')
  root.innerHTML = '<div id="stage" style="width:900px;height:700px;overflow:auto"><div id="host"></div></div>'
  document.body.appendChild(root)
  const host = root.querySelector<HTMLElement>('#host')!
  viewer = createViewer({ host, scrollElement: root.querySelector<HTMLElement>('#stage')!, pagination: true })
  await viewer.load(url)
  await until(() => host.querySelectorAll('.textLayer span').length > 0, 'text layer')
  return { v: viewer, host, page: host.querySelector<HTMLElement>('.odv-pdf-page')! }
}

/** Rotate and wait until the rotated page (canvas, text layer) has been rebuilt. */
async function rotateTo(v: ViewerController, host: HTMLElement, deg: Rot): Promise<void> {
  const old = host.querySelector('.textLayer')
  v.setRotation(deg)
  await until(() => !!host.querySelector('.textLayer span') && host.querySelector('.textLayer') !== old, `rotation ${deg}`)
  await sleep(150)
}

/** A rect as fractions of the page box. */
const frac = (el: Element | Range, page: HTMLElement): Box => {
  const p = page.getBoundingClientRect()
  const r = el.getBoundingClientRect()
  return { x: (r.left - p.left) / p.width, y: (r.top - p.top) / p.height, w: r.width / p.width, h: r.height / p.height }
}

/** Where a rect of the unrotated page ends up when the page is displayed rotated clockwise by `deg`. */
function rotated(b: Box, deg: Rot): Box {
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

function expectBox(actual: Box, expected: Box, tol: number, what: string): void {
  for (const k of ['x', 'y', 'w', 'h'] as const) {
    expect(Math.abs(actual[k] - expected[k]), `${what}: ${k} ${actual[k].toFixed(3)} vs ${expected[k].toFixed(3)}`).toBeLessThanOrEqual(tol)
  }
}

const spanOf = (host: HTMLElement, text: string): HTMLElement =>
  Array.from(host.querySelectorAll<HTMLElement>('.textLayer span')).find((s) => s.textContent?.includes(text))!

/** Bounding box (page fractions) of the dark pixels of the canvas inside `around`, grown by `grow`. */
function inkBox(canvas: HTMLCanvasElement, around: Box, grow = 0.3): Box | null {
  const ctx = canvas.getContext('2d')!
  const x0 = Math.max(0, Math.floor((around.x - around.w * grow) * canvas.width))
  const y0 = Math.max(0, Math.floor((around.y - around.h * grow) * canvas.height))
  const x1 = Math.min(canvas.width, Math.ceil((around.x + around.w * (1 + grow)) * canvas.width))
  const y1 = Math.min(canvas.height, Math.ceil((around.y + around.h * (1 + grow)) * canvas.height))
  const d = ctx.getImageData(x0, y0, x1 - x0, y1 - y0).data
  let minX = Infinity, minY = Infinity, maxX = -1, maxY = -1
  for (let y = 0; y < y1 - y0; y++) {
    for (let x = 0; x < x1 - x0; x++) {
      const i = (y * (x1 - x0) + x) * 4
      if (d[i]! < 110 && d[i + 1]! < 110 && d[i + 2]! < 110 && d[i + 3]! > 200) {
        minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y)
      }
    }
  }
  if (maxX < 0) return null
  return {
    x: (x0 + minX) / canvas.width,
    y: (y0 + minY) / canvas.height,
    w: (maxX - minX + 1) / canvas.width,
    h: (maxY - minY + 1) / canvas.height,
  }
}

const ROTATIONS = [90, 180, 270] as const

describe('rotated PDF text layer', () => {
  it('a known word sits where its glyphs are, and where rotation 0 puts it once rotated', async () => {
    const { v, host, page } = await open(sampleUrl)
    const word = 'No server. No Microsoft iframe'
    const base = frac(spanOf(host, word), page)
    // Sanity: at 0° the span covers the glyphs.
    const ink0 = inkBox(host.querySelector('canvas')!, base)!
    expect(ink0).not.toBeNull()
    expect(Math.abs(ink0.x + ink0.w / 2 - (base.x + base.w / 2))).toBeLessThan(base.w * 0.1)

    for (const deg of ROTATIONS) {
      await rotateTo(v, host, deg)
      const span = frac(spanOf(host, word), page)
      expectBox(span, rotated(base, deg), 0.012, `span at ${deg}°`)
      const ink = inkBox(host.querySelector('canvas')!, span)
      expect(ink, `glyphs under the span at ${deg}°`).not.toBeNull()
      // The glyph box and the span agree on centre (and on orientation: long side stays long).
      expect(Math.abs(ink!.x + ink!.w / 2 - (span.x + span.w / 2))).toBeLessThan(Math.max(span.w, span.h) * 0.1)
      expect(Math.abs(ink!.y + ink!.h / 2 - (span.y + span.h / 2))).toBeLessThan(Math.max(span.w, span.h) * 0.1)
      expect(ink!.w > ink!.h).toBe(span.w > span.h)
    }
  })

  it('search highlights line up with the rotated glyphs', async () => {
    const { v, host, page } = await open(sampleUrl)
    expect(await v.search('Microsoft')).toBe(1)
    const highlight = (): Box => {
      const range = Array.from((CSS as any).highlights.get('odv-search-active') as Iterable<Range>)[0]!
      return frac(range, page)
    }
    const base = highlight()
    expect(base.w).toBeGreaterThan(0.02)
    for (const deg of ROTATIONS) {
      await rotateTo(v, host, deg)
      await until(() => !!(CSS as any).highlights.get('odv-search-active'), 'highlight after re-render')
      const box = highlight()
      expectBox(box, rotated(base, deg), 0.012, `highlight at ${deg}°`)
      const ink = inkBox(host.querySelector('canvas')!, box, 0.2)
      expect(ink, `glyphs under the highlight at ${deg}°`).not.toBeNull()
      expect(Math.abs(ink!.x + ink!.w / 2 - (box.x + box.w / 2))).toBeLessThan(Math.max(box.w, box.h) * 0.15)
      expect(Math.abs(ink!.y + ink!.h / 2 - (box.y + box.h / 2))).toBeLessThan(Math.max(box.w, box.h) * 0.15)
    }
  })

  it('selection rects are the same as the unrotated ones', async () => {
    const { v, host } = await open(sampleUrl)
    const select = () => {
      const r = document.createRange()
      r.selectNodeContents(spanOf(host, 'No server'))
      document.getSelection()!.removeAllRanges()
      document.getSelection()!.addRange(r)
      return v.getSelection()!.rects
    }
    const base = select()
    expect(base.length).toBeGreaterThan(0)
    for (const deg of ROTATIONS) {
      await rotateTo(v, host, deg)
      const rects = select()
      expect(rects).toHaveLength(base.length)
      rects.forEach((r, i) => {
        expectBox({ x: r.x, y: r.y, w: r.width, h: r.height }, { x: base[i]!.x, y: base[i]!.y, w: base[i]!.width, h: base[i]!.height }, 0.012, `selection at ${deg}°`)
      })
    }
  })

  it('link annotations follow the rotated page', async () => {
    const { v, host, page } = await open(linksUrl)
    await until(() => host.querySelectorAll('.annotationLayer a').length > 0, 'links')
    const links = () => Array.from(host.querySelectorAll<HTMLElement>('.annotationLayer a')).map((a) => frac(a, page))
    const base = links()
    for (const deg of ROTATIONS) {
      const old = host.querySelector('.annotationLayer')
      v.setRotation(deg)
      await until(() => host.querySelector('.annotationLayer') !== null && host.querySelector('.annotationLayer') !== old, `links at ${deg}°`)
      await sleep(150)
      const now = links()
      expect(now).toHaveLength(base.length)
      now.forEach((b, i) => expectBox(b, rotated(base[i]!, deg), 0.012, `link ${i} at ${deg}°`))
    }
  })
})
