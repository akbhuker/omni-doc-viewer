import { describe, it, expect, vi, afterEach } from 'vitest'
import { printDocument } from '../../src/core/viewer/print'
vi.mock('../../src/core/viewer/download', () => ({
  resolveDocumentUrl: () => ({ url: 'about:blank', release: vi.fn() }),
}))

import { createWatermarkLayer, resolveWatermark } from '../../src/core/viewer/watermark'

const wm = resolveWatermark({ text: 'COPY', opacity: 0.4 })!
const frame = (): HTMLIFrameElement => document.body.querySelector('iframe')!
const frameDoc = (): Document => frame().contentWindow!.document
const jpeg = (n: number) => ({ blob: new Blob([`page${n}`], { type: 'image/jpeg' }), width: 816, height: 1056 })

afterEach(() => {
  document.querySelectorAll('iframe').forEach((f) => f.remove())
  vi.restoreAllMocks()
})

describe('print with a watermark: DOM formats', () => {
  it('replaces the cloned overlays by hardened ones made in the frame (CSSOM, so a strict CSP allows it)', () => {
    const host = document.createElement('div')
    const page = document.createElement('section')
    page.textContent = 'body text'
    page.appendChild(createWatermarkLayer(wm))
    host.appendChild(page)
    printDocument({ type: 'docx', host, pages: [page], watermark: wm })
    const doc = frameDoc()
    const layer = doc.querySelector<HTMLElement>('section [data-odv-watermark]')!
    expect(layer.className).toBe('odv-watermark odv-watermark-print')
    expect(layer.tagName).toBe('IMG') // replaced element: no ::before / ::after can be drawn over it
    expect(layer.ownerDocument).toBe(doc)
    expect(layer.style.getPropertyPriority('display')).toBe('important')
    expect(layer.style.getPropertyValue('z-index')).toBe('2147483647')
    expect(layer.style.backgroundImage).toContain('data:image/svg+xml')
    expect(layer.getAttribute('aria-hidden')).toBe('true')
    expect(layer.parentElement!.hasAttribute('data-odv-watermark-host')).toBe(true) // its page's pseudo-elements are switched off
    expect(doc.head.textContent).toContain('[data-odv-watermark-host]::after')
    expect(host.querySelector<HTMLElement>('[data-odv-watermark]')!.style.backgroundImage).toContain('data:image/svg+xml') // live one untouched
  })

  it('adds one sheet-sized, repeating overlay for virtualized-table print HTML', () => {
    // `position:fixed` repeats on every printed sheet; an absolute overlay as tall as the whole
    // table drifts off the sheets once the body margin is repeated at each page break.
    const host = document.createElement('div')
    printDocument({ type: 'csv', host, printHtml: '<table><tbody><tr><td>cell</td></tr></tbody></table>', watermark: wm })
    const doc = frameDoc()
    const layers = doc.querySelectorAll('[data-odv-watermark]')
    expect(layers).toHaveLength(1)
    expect(layers[0]!.className).toBe('odv-watermark odv-watermark-print odv-watermark-fixed')
    expect(layers[0]!.parentElement).toBe(doc.body) // outside the zoomed content
    expect(doc.querySelector('.odv-print table')).not.toBeNull()
    expect((layers[0] as HTMLElement).style.getPropertyValue('position')).toBe('fixed')
    expect((layers[0] as HTMLElement).style.getPropertyPriority('position')).toBe('important')
  })

  it('turns a whole-document overlay (markdown, text, ...) into the repeating sheet overlay, keeping per-page ones', () => {
    const host = document.createElement('div')
    const page = document.createElement('section')
    page.appendChild(createWatermarkLayer(wm))
    host.append(page, createWatermarkLayer(wm)) // one overlay inside a page, one over the whole host
    printDocument({ type: 'docx', host, pages: [page], watermark: wm })
    const doc = frameDoc()
    expect(doc.querySelectorAll('[data-odv-watermark]')).toHaveLength(2)
    expect(doc.querySelectorAll('section > [data-odv-watermark]:not(.odv-watermark-fixed)')).toHaveLength(1)
    expect(doc.querySelectorAll('body > .odv-watermark-fixed')).toHaveLength(1)
    expect(doc.querySelector('.odv-print > [data-odv-watermark]')).toBeNull()
  })

  it('adds nothing without a watermark', () => {
    const host = document.createElement('div')
    host.innerHTML = '<p>x</p>'
    printDocument({ type: 'docx', host })
    expect(frameDoc().querySelector('[data-odv-watermark]')).toBeNull()
  })
})

describe('print with a watermark: PDF', () => {
  it('prints page images (150 dpi, in order) with the overlay instead of the original file', async () => {
    const renderPageImage = vi.fn(async (n: number, _opts: { dpi: number; signal?: AbortSignal }) => jpeg(n))
    printDocument({
      type: 'pdf',
      host: null,
      bytes: new Uint8Array([1]),
      watermark: wm,
      renderPageImage,
      pageCount: 3,
    })
    await vi.waitFor(() => expect(document.body.querySelector('iframe')).not.toBeNull())
    expect(renderPageImage.mock.calls.map((c) => [c[0], c[1].dpi])).toEqual([
      [1, 150],
      [2, 150],
      [3, 150],
    ])
    const doc = frameDoc()
    const pages = doc.querySelectorAll('.odv-print-pdfpage')
    expect(pages).toHaveLength(3)
    pages.forEach((p) => {
      expect(p.querySelector('img')!.getAttribute('src')).toMatch(/^(blob|data):/)
      expect(p.querySelector('[data-odv-watermark].odv-watermark-print')).not.toBeNull()
    })
    pages.forEach((p) => expect((p.querySelector('[data-odv-watermark]') as HTMLElement).style.backgroundImage).toContain('data:image/svg+xml'))
  })

  it('renders pages one at a time', async () => {
    let active = 0
    let peak = 0
    const renderPageImage = vi.fn(async (n: number) => {
      peak = Math.max(peak, ++active)
      await new Promise((r) => setTimeout(r, 5))
      active--
      return jpeg(n)
    })
    printDocument({ type: 'pdf', host: null, watermark: wm, renderPageImage, pageCount: 4 })
    await vi.waitFor(() => expect(document.body.querySelector('iframe')).not.toBeNull())
    expect(peak).toBe(1)
  })

  it('releases the page images once the frame is done', async () => {
    const revoke = vi.spyOn(URL, 'revokeObjectURL')
    let n = 0
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:test/${++n}`)
    // happy-dom's img.decode() never settles for blob: images (a real browser's does).
    const decode = vi.spyOn(HTMLImageElement.prototype, 'decode').mockResolvedValue(undefined)
    printDocument({ type: 'pdf', host: null, watermark: wm, renderPageImage: async (n) => jpeg(n), pageCount: 2 })
    await vi.waitFor(() => expect(document.body.querySelector('iframe')).not.toBeNull())
    // The frame prints as soon as its images are ready, then is torn down and the page images released.
    await vi.waitFor(() => expect(revoke.mock.calls.map((c) => c[0])).toEqual(expect.arrayContaining(['blob:test/1', 'blob:test/2'])), { timeout: 4000 })
    expect(document.body.querySelector('iframe')).toBeNull()
    decode.mockRestore()
  })

  it('does not print the unwatermarked file when a page fails: it warns instead', async () => {
    const onWarning = vi.fn()
    printDocument({
      type: 'pdf',
      host: null,
      bytes: new Uint8Array([1]),
      watermark: wm,
      renderPageImage: async (n) => {
        if (n === 2) throw new Error('boom')
        return jpeg(n)
      },
      pageCount: 3,
      onWarning,
    })
    await vi.waitFor(() => expect(onWarning).toHaveBeenCalled())
    expect(onWarning.mock.calls[0]![0]).toMatchObject({ code: 'print/watermark-failed' })
    expect(onWarning.mock.calls[0]![0].message).toContain('boom')
    expect(document.body.querySelector('iframe')).toBeNull()
  })

  it('stops rasterizing when aborted', async () => {
    const ac = new AbortController()
    const renderPageImage = vi.fn(async (n: number) => {
      if (n === 1) ac.abort()
      return jpeg(n)
    })
    const onWarning = vi.fn()
    printDocument({ type: 'pdf', host: null, watermark: wm, renderPageImage, pageCount: 5, signal: ac.signal, onWarning })
    await new Promise((r) => setTimeout(r, 30))
    expect(renderPageImage).toHaveBeenCalledTimes(1)
    expect(onWarning).not.toHaveBeenCalled()
    expect(document.body.querySelector('iframe')).toBeNull()
  })

  it('falls back to the original file, with a warning, when the renderer cannot rasterize', () => {
    const onWarning = vi.fn()
    printDocument({ type: 'pdf', host: null, bytes: new Uint8Array([1]), watermark: wm, pageCount: 2, onWarning })
    expect(onWarning).toHaveBeenCalledWith(expect.objectContaining({ code: 'print/watermark-skipped' }))
    expect(frame().getAttribute('src')).toBe('about:blank')
  })
})

describe('print a PDF with highlights (no watermark)', () => {
  it('prints page images (the renderer paints the highlights in) and no watermark overlay', async () => {
    const renderPageImage = vi.fn(async (n: number) => jpeg(n))
    printDocument({ type: 'pdf', host: null, annotated: true, renderPageImage, pageCount: 2 })
    await vi.waitFor(() => expect(document.body.querySelector('iframe')).not.toBeNull())
    expect(renderPageImage).toHaveBeenCalledTimes(2)
    const doc = frameDoc()
    expect(doc.querySelectorAll('.odv-print-pdfpage')).toHaveLength(2)
    expect(doc.querySelectorAll('[data-odv-watermark]')).toHaveLength(0)
  })

  it('prints the original file when nothing is annotated or the renderer cannot rasterize', () => {
    const onWarning = vi.fn()
    printDocument({ type: 'pdf', host: null, bytes: new Uint8Array([1]), annotated: true, pageCount: 2, onWarning })
    expect(frame().getAttribute('src')).toBe('about:blank')
    expect(onWarning).not.toHaveBeenCalled()
  })

  it('falls back to the file, with a warning, when a page fails', async () => {
    const onWarning = vi.fn()
    printDocument({
      type: 'pdf',
      host: null,
      bytes: new Uint8Array([1]),
      annotated: true,
      renderPageImage: async () => {
        throw new Error('boom')
      },
      pageCount: 1,
      onWarning,
    })
    await vi.waitFor(() => expect(onWarning).toHaveBeenCalled())
    expect(onWarning.mock.calls[0]![0]).toMatchObject({ code: 'print/annotations-skipped' })
    expect(frame().getAttribute('src')).toBe('about:blank')
  })
})
