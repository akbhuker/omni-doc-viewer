import { describe, it, expect, afterEach } from 'vitest'
import { renderDocument, printDocument, createViewer } from '../../src/core'
import type { RenderResult, ViewerController } from '../../src/core'
import chartUrl from '../fixtures/generated/chart.pptx?url'
import headingsDocxUrl from '../fixtures/generated/headings.docx?url'
import sampleMdUrl from '../../demo/public/samples/sample.md?url'

let result: RenderResult | undefined
afterEach(() => {
  result?.destroy()
  result = undefined
  document.querySelectorAll('iframe').forEach((f) => f.remove())
})

const lastFrame = (): HTMLIFrameElement => {
  const frames = document.querySelectorAll('iframe')
  return frames[frames.length - 1] as HTMLIFrameElement
}

/** Run printDocument with the frame's print() stubbed; resolves with what the frame looked like at print time. */
function printAndCapture<T>(input: Parameters<typeof printDocument>[0], capture: (doc: Document) => T): Promise<{ at: T; count: number }> {
  return new Promise((resolve, reject) => {
    let count = 0
    let at: T | undefined
    printDocument(input)
    const win = lastFrame().contentWindow!
    win.print = () => {
      count++
      if (count === 1) at = capture(win.document)
    }
    // Wait past the fallback timer + image wait to also catch a double print.
    setTimeout(() => (count > 0 ? resolve({ at: at as T, count }) : reject(new Error('print() was never called'))), 2500)
  })
}

describe('print (real browser)', () => {
  it('prints all 5000 rows of a virtualized CSV, not just the window', async () => {
    const lines = ['id,name', ...Array.from({ length: 5000 }, (_, r) => `${r},name ${r}`)]
    const container = document.createElement('div')
    container.style.height = '400px'
    document.body.appendChild(container)
    result = await renderDocument({ container, source: new TextEncoder().encode(lines.join('\n')), type: 'csv' })
    expect(container.querySelectorAll('tbody tr[data-row]').length).toBeLessThan(200) // the live DOM is a window
    const { at, count } = await printAndCapture(
      { type: 'csv', host: container, printHtml: result.getPrintHtml!() },
      (doc) => ({
        rows: doc.querySelectorAll('tbody tr').length,
        head: doc.querySelector('thead')?.textContent,
        display: getComputedStyle(doc.querySelector('thead')!).display,
      }),
    )
    expect(count).toBe(1)
    expect(at.rows).toBe(5000)
    expect(at.head).toBe('idname')
    expect(at.display).toBe('table-header-group') // repeats on each printed page
    container.remove()
  })

  const inked = (c: HTMLCanvasElement | HTMLImageElement, w: number, h: number): boolean => {
    const t = document.createElement('canvas')
    t.width = w
    t.height = h
    const ctx = t.getContext('2d')!
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, w, h)
    ctx.drawImage(c, 0, 0, w, h)
    const d = ctx.getImageData(0, 0, w, h).data
    for (let i = 0; i < d.length; i += 4) if (d[i] !== 255 || d[i + 1] !== 255 || d[i + 2] !== 255) return true
    return false
  }

  it('prints canvases as loaded, non-blank images keeping class and CSS size', async () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    // A retina-style canvas: 2x pixels, drawn at half CSS size, scaled by a parent transform.
    const wrap = document.createElement('div')
    wrap.style.transform = 'scale(0.5)'
    const canvas = document.createElement('canvas')
    canvas.className = 'chart-canvas'
    canvas.width = 400
    canvas.height = 200
    canvas.style.width = '200px'
    canvas.style.height = '100px'
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = '#d00'
    ctx.fillRect(20, 20, 300, 100)
    wrap.appendChild(canvas)
    container.appendChild(wrap)
    const liveHtml = container.innerHTML

    const { at, count } = await printAndCapture({ type: 'pptx', host: container }, (doc) => {
      const imgs = Array.from(doc.querySelectorAll('img'))
      const img = imgs[0]
      return {
        canvases: doc.querySelectorAll('canvas').length,
        n: imgs.length,
        complete: img?.complete,
        natural: img?.naturalWidth,
        cls: img?.className,
        cssW: img ? getComputedStyle(img).width : '',
        cssH: img ? getComputedStyle(img).height : '',
        inked: img ? inked(img, img.naturalWidth, img.naturalHeight) : false,
      }
    })
    expect(count).toBe(1)
    expect(at).toMatchObject({ canvases: 0, n: 1, complete: true, natural: 400, cls: 'chart-canvas', cssW: '200px', cssH: '100px', inked: true })
    expect(container.innerHTML).toBe(liveHtml) // live DOM untouched
    expect(container.querySelector('canvas')).toBe(canvas)
    container.remove()
  })

  it('leaves tainted canvases in place', async () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const canvas = document.createElement('canvas')
    canvas.width = 20
    canvas.height = 20
    canvas.toDataURL = () => {
      throw new DOMException('tainted', 'SecurityError')
    }
    container.appendChild(canvas)
    const { at } = await printAndCapture({ type: 'pptx', host: container }, (doc) => doc.querySelectorAll('canvas').length)
    expect(at).toBe(1)
    container.remove()
  })

  it('prints a deck with a chart (SVG chart survives the clone)', async () => {
    const container = document.createElement('div')
    container.style.width = '800px'
    document.body.appendChild(container)
    result = await renderDocument({ container, source: chartUrl })
    for (let i = 0; i < 50 && container.querySelectorAll('[_echarts_instance_] svg path').length < 6; i++) await new Promise((r) => setTimeout(r, 100))
    const live = container.querySelectorAll('[_echarts_instance_] svg path').length
    expect(live).toBeGreaterThan(5)
    const { at } = await printAndCapture({ type: 'pptx', host: container }, (doc) => doc.querySelectorAll('[_echarts_instance_] svg path').length)
    expect(at).toBe(live)
    container.remove()
  })
})

/**
 * What the print frame looks like in a real engine, through a real viewer. The frame's rules apply
 * on screen as well (they are not `@media print`), so computed styles are the ones used for the
 * sheets. Chrome's own paginated layout (page.pdf) was checked by printing the frame to PDF with Playwright (page.pdf) and inspecting the pages.
 */
describe('print frame layout (real browser)', () => {
  let viewer: ViewerController | undefined
  let root: HTMLElement | undefined
  afterEach(() => {
    viewer?.destroy()
    viewer = undefined
    root?.remove()
    root = undefined
  })

  async function open(url: string, theme?: 'dark'): Promise<ViewerController> {
    root = document.createElement('div')
    root.innerHTML = '<div style="width:900px;height:600px;overflow:auto"><div></div></div>'
    document.body.appendChild(root)
    const stage = root.firstElementChild as HTMLElement
    viewer = createViewer({ host: stage.firstElementChild as HTMLElement, scrollElement: stage, pagination: true, theme })
    await viewer.load(url)
    return viewer
  }

  const printOf = <T,>(v: ViewerController, capture: (doc: Document) => T): Promise<T> =>
    new Promise((resolve, reject) => {
      const seen = new Set(document.querySelectorAll('iframe'))
      const mo = new MutationObserver(() => {
        const f = Array.from(document.querySelectorAll('iframe')).find((x) => !seen.has(x))
        if (!f) return
        mo.disconnect()
        const win = f.contentWindow!
        win.print = () => resolve(capture(win.document))
      })
      mo.observe(document.body, { childList: true })
      setTimeout(() => reject(new Error('print() was never called')), 15_000)
      v.print()
    })

  it('repeats the page margin at every page break', async () => {
    const v = await open(sampleMdUrl)
    const out = await printOf(v, (doc) => {
      const cs = getComputedStyle(doc.body)
      return { // Safari exposes the property only under its prefix.
      clone: cs.getPropertyValue('box-decoration-break') || cs.getPropertyValue('-webkit-box-decoration-break'), pad: cs.paddingTop }
    })
    expect(out.clone).toBe('clone')
    expect(parseFloat(out.pad)).toBeGreaterThan(40) // 12mm
  })

  it('prints each DOCX page on a sheet of its own, scaled to the printable width', async () => {
    const v = await open(headingsDocxUrl)
    const out = await printOf(v, (doc) => {
      const sections = Array.from(doc.querySelectorAll<HTMLElement>('.odv-docx-content-wrapper > section'))
      return {
        n: sections.length,
        after: sections.map((s) => getComputedStyle(s).getPropertyValue('break-after')),
        inside: getComputedStyle(sections[0]!).getPropertyValue('break-inside'),
        shadow: getComputedStyle(sections[0]!).boxShadow,
        zoom: getComputedStyle(doc.querySelector('.odv-print')!).getPropertyValue('zoom'),
      }
    })
    expect(out.n).toBeGreaterThan(1)
    expect(out.after.slice(0, -1).every((a) => a === 'page')).toBe(true)
    expect(out.after.at(-1)).toBe('auto')
    expect(out.inside).toBe('avoid')
    expect(out.shadow).toBe('none')
    expect(parseFloat(out.zoom)).toBeCloseTo(680 / 816, 2) // US Letter is 816px wide, not the 612 its pt value reads as
  })

  it('prints a dark-themed viewer in the light palette (no ink-heavy dark background)', async () => {
    const v = await open(sampleMdUrl, 'dark')
    expect(getComputedStyle(root!.querySelector('[data-odv-theme]')!).getPropertyValue('--odv-fg').trim()).toBe('#e6e6ea') // really dark on screen
    const out = await printOf(v, (doc) => {
      const cs = getComputedStyle(doc.body)
      const p = doc.querySelector('p')!
      return { fg: cs.getPropertyValue('--odv-fg').trim(), bg: cs.backgroundColor, text: getComputedStyle(p).color, themed: !!doc.querySelector('[data-odv-theme]') }
    })
    expect(out.themed).toBe(false)
    expect(out.fg).toBe('#1d1d1f')
    expect(out.bg).toMatch(/^(rgba\(0, 0, 0, 0\)|rgb\(255, 255, 255\))$/)
    expect(out.text).not.toBe('rgb(230, 230, 234)')
  })
})
