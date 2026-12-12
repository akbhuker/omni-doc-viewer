import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import UTIF from 'utif2'
import { renderDocument } from '../../src/core/render'
import type { RenderResult } from '../../src/core/types'
import { makeTiff } from '../helpers/tiff-fixtures'
import { intersectionObservers } from '../setup.dom'

let container: HTMLDivElement
let result: RenderResult | undefined

beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  intersectionObservers.length = 0
})
afterEach(() => {
  result?.destroy()
  result = undefined
  container.remove()
  vi.restoreAllMocks()
})

const file = (bytes: Uint8Array, name = 'scan.tif') => new File([bytes.slice()], name)

describe('tiff renderer', () => {
  it('creates one sized page box per IFD and decodes none until they are near the viewport', async () => {
    const decode = vi.spyOn(UTIF as any, 'decodeImage')
    const tiff = makeTiff(Array.from({ length: 50 }, (_, i) => ({ width: 40, height: 60, fill: [i, 0, 0] })))
    result = await renderDocument({ container, source: file(tiff) })
    expect(result.type).toBe('tiff')
    expect(result.meta.pageCount).toBe(50)
    expect(result.pages).toHaveLength(50)
    expect(result.pages![0]!.style.aspectRatio).toMatch(/^0\.6666/)
    expect(result.pages![0]!.style.maxWidth).toBe('var(--odv-page-max-width, 100%)')
    expect((result.pages![0]!.parentElement as HTMLElement).style.alignItems).toBe('safe center')
    expect(container.querySelector('canvas')).toBeNull()
    expect(decode).not.toHaveBeenCalled()

    const io = intersectionObservers.at(-1)!
    expect(io.targets.size).toBe(50)
    io.trigger(result.pages![0]!, true)
    io.trigger(result.pages![1]!, true)
    await vi.waitFor(() => expect(container.querySelectorAll('canvas')).toHaveLength(2))
    expect(decode).toHaveBeenCalledTimes(2)
    expect(result.pages![0]!.querySelector('canvas')!.width).toBe(40)

    // Scrolled away: the pixels are released, and decoded again when it returns.
    io.trigger(result.pages![0]!, false)
    expect(result.pages![0]!.querySelector('canvas')).toBeNull()
    io.trigger(result.pages![0]!, true)
    await vi.waitFor(() => expect(result!.pages![0]!.querySelector('canvas')).not.toBeNull())
    expect(decode).toHaveBeenCalledTimes(3)
  })

  it('uses the nearest scroll parent as the observer root', async () => {
    const scroller = document.createElement('div')
    scroller.style.overflowY = 'auto'
    const host = document.createElement('div')
    scroller.appendChild(host)
    container.appendChild(scroller)
    result = await renderDocument({ container: host, source: file(makeTiff([{ width: 8, height: 8 }])) })
    expect(intersectionObservers.at(-1)!.options?.root).toBe(scroller)
  })

  it('skips thumbnail sub-images and honours a fax resolution aspect', async () => {
    const tiff = makeTiff([
      { width: 1728, height: 1143, mode: 'bilevel', xres: 204, yres: 98, resUnit: 2 },
      { width: 108, height: 71, mode: 'bilevel', subfileType: 1 },
    ])
    result = await renderDocument({ container, source: file(tiff) })
    expect(result.pages).toHaveLength(1)
    const ratio = parseFloat(result.pages![0]!.style.aspectRatio)
    expect(ratio).toBeCloseTo((1728 * 98) / (1143 * 204), 3)
    expect(result.pages![0]!.style.width).toBe('1728px')
  })

  it('decodes a page that was hidden (paged mode) when it is shown again', async () => {
    const decode = vi.spyOn(UTIF as any, 'decodeImage')
    result = await renderDocument({ container, source: file(makeTiff([{ width: 8, height: 8 }, { width: 8, height: 8 }])) })
    const io = intersectionObservers.at(-1)!
    const second = result.pages![1]!
    second.style.display = 'none'
    io.trigger(second, false)
    expect(decode).not.toHaveBeenCalled()
    second.style.display = ''
    io.trigger(second, true)
    await vi.waitFor(() => expect(second.querySelector('canvas')).not.toBeNull())
    expect(decode).toHaveBeenCalledTimes(1)
  })

  it('notifies onPageRendered and stops after unsubscribe', async () => {
    result = await renderDocument({ container, source: file(makeTiff([{ width: 8, height: 8 }, { width: 8, height: 8 }])) })
    const seen: number[] = []
    const off = result.onPageRendered!((n) => seen.push(n))
    const io = intersectionObservers.at(-1)!
    io.trigger(result.pages![1]!, true)
    await vi.waitFor(() => expect(seen).toEqual([2]))
    off()
    io.trigger(result.pages![0]!, true)
    await vi.waitFor(() => expect(result!.pages![0]!.querySelector('canvas')).not.toBeNull())
    expect(seen).toEqual([2])
  })

  it('shows a message (and warns) for a compression it cannot decode, without failing the document', async () => {
    const warnings: string[] = []
    const tiff = makeTiff([{ width: 8, height: 8 }, { width: 8, height: 8, extra: [[259, 3, 1, 34712]] }])
    result = await renderDocument({ container, source: file(tiff), onWarning: (w) => warnings.push(w.code) })
    const io = intersectionObservers.at(-1)!
    io.trigger(result.pages![1]!, true)
    await vi.waitFor(() => expect(result!.pages![1]!.querySelector('.odv-tiff-error')).not.toBeNull())
    expect(result.pages![1]!.textContent).toMatch(/compression/i)
    expect(warnings).toContain('tiff/page-failed')
  })

  it('does not let a damaged strip crash the page', async () => {
    const t = makeTiff([{ width: 8, height: 8, compression: 32773 }])
    // Corrupt the PackBits data.
    t.fill(0x80, 8, 40)
    result = await renderDocument({ container, source: file(t) })
    intersectionObservers.at(-1)!.trigger(result.pages![0]!, true)
    await vi.waitFor(() => expect(result!.pages![0]!.firstElementChild).not.toBeNull())
  })

  it('rejects absurd and corrupt files with TIFF_INVALID', async () => {
    const reject = (bytes: Uint8Array) => renderDocument({ container, source: file(bytes), type: 'tiff' }).then(() => 'ok', (e) => (e as { code?: string }).code)
    expect(await reject(makeTiff([{ width: 40000, height: 4, mode: 'bilevel' }]))).toBe('TIFF_INVALID')
    expect(await reject(makeTiff([{ width: 20000, height: 20000, mode: 'bilevel' }]))).toBe('TIFF_INVALID')
    expect(await reject(Uint8Array.from([0x49, 0x49, 0x2a, 0x00, 8, 0, 0, 0]))).toBe('TIFF_INVALID')
    expect(await reject(new TextEncoder().encode('definitely not a tiff'))).toBe('TIFF_INVALID')
    const full = makeTiff([{ width: 8, height: 8 }])
    expect(await reject(full.subarray(0, 30))).toBe('TIFF_INVALID')
  })

  it('detects TIFF without a filename or MIME type', async () => {
    result = await renderDocument({ container, source: new Blob([makeTiff([{ width: 8, height: 8 }]).slice()]) })
    expect(result.type).toBe('tiff')
  })

  it('exposes thumbnails and clears the container on destroy', async () => {
    result = await renderDocument({ container, source: file(makeTiff([{ width: 40, height: 60 }, { width: 40, height: 60 }])) })
    expect(result.thumbnails?.count).toBe(2)
    const thumb = await result.thumbnails!.render(1, { width: 20 })
    expect(thumb.style.width).toBe('20px')
    expect(thumb.querySelector('canvas')!.width).toBeGreaterThan(0)
    expect(typeof result.getPrintHtml).toBe('function')
    result.destroy()
    expect(container.childElementCount).toBe(0)
    result = undefined
  })
})
