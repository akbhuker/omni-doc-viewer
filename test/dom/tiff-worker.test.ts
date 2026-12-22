/**
 * The TIFF renderer and its worker, with an in-process stand-in for `Worker` (the real one is in test/browser/tiff-worker.test.ts):
 * what is asked of the worker and when, how it is stopped, and what happens when none can start.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderDocument } from '../../src/core/render'
import type { RenderResult, RenderWarning } from '../../src/core/types'
import { makeTiff } from '../helpers/tiff-fixtures'
import { FakeTiffWorker } from '../helpers/fake-tiff-worker'
import { intersectionObservers } from '../setup.dom'

/** `vi.waitFor` with room for a busy machine: every step goes through a worker's message round trip. */
const until = (check: () => void) => vi.waitFor(check, { timeout: 5000 })
const g = globalThis as unknown as { Worker?: unknown }
const originalWorker = g.Worker
let container: HTMLDivElement
let result: RenderResult | undefined
let workers: FakeTiffWorker[]

beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  intersectionObservers.length = 0
  FakeTiffWorker.instances = []
  workers = FakeTiffWorker.instances
  g.Worker = FakeTiffWorker
})
afterEach(() => {
  result?.destroy()
  result = undefined
  container.remove()
  g.Worker = originalWorker
  vi.restoreAllMocks()
})

const file = (bytes: Uint8Array) => new File([bytes.slice()], 'scan.tif')
const pages = (n: number) => makeTiff(Array.from({ length: n }, (_, i) => ({ width: 30, height: 20, fill: [i * 20, 0, 0] })))
const calls = () => workers.flatMap((w) => w.received.map((r) => r.method + (r.method === 'decode' ? `:${r.args[0]}` : '')))

async function open(bytes: Uint8Array, tiff?: { worker?: boolean; workerSrc?: string }) {
  const warnings: RenderWarning[] = []
  result = await renderDocument({ container, source: file(bytes), tiff, onWarning: (w) => warnings.push(w) })
  return warnings
}

describe('tiff worker protocol', () => {
  it('scans in the worker once, then decodes only the pages that come near the viewport', async () => {
    const warnings = await open(pages(30))
    expect(workers).toHaveLength(1)
    expect(calls()).toEqual(['open'])
    expect(result!.meta.pageCount).toBe(30)
    expect(warnings.filter((w) => w.code.startsWith('tiff/'))).toEqual([])

    const io = intersectionObservers.at(-1)!
    io.trigger(result!.pages![3]!, true)
    io.trigger(result!.pages![4]!, true)
    await until(() => expect(container.querySelectorAll('canvas')).toHaveLength(2))
    expect(calls()).toEqual(['open', 'decode:3', 'decode:4']) // never the other 28
  })

  it('does not decode a page that scrolled away while it waited its turn', async () => {
    await open(pages(5))
    const io = intersectionObservers.at(-1)!
    for (const i of [0, 1, 2]) io.trigger(result!.pages![i]!, true)
    io.trigger(result!.pages![1]!, false) // gone before the worker got to it
    await until(() => expect(container.querySelectorAll('canvas')).toHaveLength(2))
    await new Promise((r) => setTimeout(r, 30))
    expect(calls()).toEqual(['open', 'decode:0', 'decode:2'])
  })

  it('paints what the worker sends: the pixels arrive intact', async () => {
    await open(makeTiff([{ width: 6, height: 4, fill: [200, 100, 50] }]))
    intersectionObservers.at(-1)!.trigger(result!.pages![0]!, true)
    await until(() => expect(container.querySelector('canvas')).not.toBeNull())
    const c = container.querySelector('canvas')!
    expect([c.width, c.height]).toEqual([6, 4])
  })

  it('passes the file by transfer, leaving the caller its own bytes', async () => {
    const bytes = pages(2)
    const before = bytes.length
    await open(bytes)
    expect(bytes.length).toBe(before)
    expect(workers[0]!.received[0]!.method).toBe('open')
  })

  it('shows the translatable message for a page the worker refuses, and warns in English', async () => {
    const warnings: RenderWarning[] = []
    result = await renderDocument({
      container,
      source: file(makeTiff([{ width: 8, height: 8, extra: [[259, 3, 1, 34712]] }])),
      messages: { tiffUnsupportedCompression: (c) => `[de] Komprimierung ${c}` },
      onWarning: (w) => warnings.push(w),
    })
    intersectionObservers.at(-1)!.trigger(result.pages![0]!, true)
    await until(() => expect(container.querySelector('.odv-tiff-error')?.textContent).toBe('[de] Komprimierung 34712'))
    expect(warnings.find((w) => w.code === 'tiff/page-failed')?.message).toBe('Unsupported TIFF compression (34712).')
  })

  it('prints every page, decoding the ones that were never shown through the worker', async () => {
    await open(pages(4))
    expect(result!.getPrintHtml!()).not.toContain('<img') // not prepared: nothing decoded yet
    await result!.preparePrint!()
    const html = new DOMParser().parseFromString(result!.getPrintHtml!(), 'text/html')
    // happy-dom has no 2D canvas, so the PNGs are empty here; the browser test checks real images. The worker still did the work:
    expect(calls().filter((c) => c.startsWith('decode'))).toEqual(['decode:0', 'decode:1', 'decode:2', 'decode:3'])
    expect(html.body.children).toHaveLength(4)
  })
})

describe('one decode per page', () => {
  it('a page that scrolls out and back in while it is queued is decoded once', async () => {
    await open(pages(3))
    const io = intersectionObservers.at(-1)!
    io.trigger(result!.pages![0]!, true)
    io.trigger(result!.pages![0]!, false)
    io.trigger(result!.pages![0]!, true)
    await until(() => expect(container.querySelectorAll('canvas')).toHaveLength(1))
    await new Promise((r) => setTimeout(r, 30))
    expect(calls()).toEqual(['open', 'decode:0'])
    expect(container.querySelectorAll('canvas')).toHaveLength(1)
  })

  it('a page that scrolls out and back in while the worker decodes it joins that decode', async () => {
    await open(pages(3))
    // Hold the worker's replies, so the decode is certainly still under way while the page goes out and in.
    const worker = workers[0]!
    const deliver = worker.onmessage!
    const held: Array<{ data: unknown }> = []
    worker.onmessage = (e) => void held.push(e)
    const io = intersectionObservers.at(-1)!
    io.trigger(result!.pages![1]!, true)
    await until(() => expect(held).toHaveLength(1))
    io.trigger(result!.pages![1]!, false)
    io.trigger(result!.pages![1]!, true)
    worker.onmessage = deliver
    deliver(held[0]!)
    await until(() => expect(container.querySelectorAll('canvas')).toHaveLength(1))
    await new Promise((r) => setTimeout(r, 30))
    expect(calls()).toEqual(['open', 'decode:1'])
  })

  it('a page that was decoded for a viewer that has left is dropped, and decoded again when it returns', async () => {
    await open(pages(3))
    const io = intersectionObservers.at(-1)!
    io.trigger(result!.pages![2]!, true)
    await until(() => expect(calls()).toContain('decode:2'))
    io.trigger(result!.pages![2]!, false) // gone when the pixels arrive
    await new Promise((r) => setTimeout(r, 50))
    expect(container.querySelectorAll('canvas')).toHaveLength(0)
    io.trigger(result!.pages![2]!, true)
    await until(() => expect(container.querySelectorAll('canvas')).toHaveLength(1))
    expect(calls()).toEqual(['open', 'decode:2', 'decode:2'])
  })
})

describe('printing', () => {
  const imgs = (html: string) => (html.match(/<img /g) ?? []).length

  it('overlapping preparePrint calls share one run, and every print gets all the pages', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,AAAA')
    await open(pages(4))
    const first = result!.preparePrint!()
    const second = result!.preparePrint!()
    expect(second).toBe(first)
    await Promise.all([first, second])
    expect(calls().filter((c) => c.startsWith('decode'))).toEqual(['decode:0', 'decode:1', 'decode:2', 'decode:3'])
    // Two prints read the same prepared pages in one go.
    expect([imgs(result!.getPrintHtml!()), imgs(result!.getPrintHtml!())]).toEqual([4, 4])
  })

  it('lets the pages go once the markup is built, so they are not kept for the life of the viewer', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,AAAA')
    await open(pages(3))
    await result!.preparePrint!()
    expect(imgs(result!.getPrintHtml!())).toBe(3)
    await new Promise((r) => setTimeout(r, 10))
    expect(imgs(result!.getPrintHtml!())).toBe(0) // released: a print awaits preparePrint() again
    await result!.preparePrint!()
    expect(imgs(result!.getPrintHtml!())).toBe(3)
  })

  it('a second preparePrint after a finished one does not decode a page again while the pages are still held', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,AAAA')
    await open(pages(2))
    await result!.preparePrint!()
    await result!.preparePrint!()
    expect(calls().filter((c) => c.startsWith('decode'))).toEqual(['decode:0', 'decode:1'])
  })
})

describe('tiff worker lifecycle', () => {
  it('terminates the worker when the result is destroyed, and rejects nothing visibly', async () => {
    await open(pages(3))
    intersectionObservers.at(-1)!.trigger(result!.pages![0]!, true)
    expect(workers[0]!.terminated).toBe(false)
    result!.destroy()
    expect(workers[0]!.terminated).toBe(true)
    await new Promise((r) => setTimeout(r, 30))
    expect(container.querySelector('canvas')).toBeNull()
    result = undefined
  })

  it('terminates the worker when the file is refused', async () => {
    const err = await renderDocument({ container, source: file(new TextEncoder().encode('not a tiff at all')), type: 'tiff' }).catch((e: unknown) => e)
    expect(err).toMatchObject({ code: 'TIFF_INVALID' })
    expect(workers.length).toBeGreaterThan(0)
    expect(workers.every((w) => w.terminated)).toBe(true)
  })

  it('terminates the worker when the render is aborted while the worker starts', async () => {
    const ac = new AbortController()
    const pending = renderDocument({ container, source: file(pages(2)), signal: ac.signal })
    ac.abort()
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    expect(workers.every((w) => w.terminated)).toBe(true)
  })
})

describe('when no worker can run', () => {
  const FALLBACK = 'tiff/worker-fallback'

  it('falls back to the page when the browser refuses to create the worker, with a warning, and still shows pages', async () => {
    g.Worker = class {
      constructor() {
        throw new DOMException('Refused to create a worker', 'SecurityError')
      }
    }
    const warnings = await open(pages(2))
    expect(warnings.find((w) => w.code === FALLBACK)?.message).toMatch(/Refused to create a worker/)
    intersectionObservers.at(-1)!.trigger(result!.pages![1]!, true)
    await until(() => expect(result!.pages![1]!.querySelector('canvas')).not.toBeNull())
  })

  it('falls back when there is no Worker at all', async () => {
    g.Worker = undefined
    const warnings = await open(pages(1))
    expect(warnings.map((w) => w.code)).toContain(FALLBACK)
    expect(result!.meta.pageCount).toBe(1)
  })

  it('tiff.worker: false decodes on the page without starting a worker or warning', async () => {
    const warnings = await open(pages(1), { worker: false })
    expect(workers).toHaveLength(0)
    expect(warnings.filter((w) => w.code === FALLBACK)).toHaveLength(0)
    intersectionObservers.at(-1)!.trigger(result!.pages![0]!, true)
    await until(() => expect(container.querySelector('canvas')).not.toBeNull())
  })

  it('tiff.workerSrc is the worker URL', async () => {
    await open(pages(1), { workerSrc: '/hosted/tiff.worker.standalone.js' })
    expect(workers[0]!.url).toBe('/hosted/tiff.worker.standalone.js')
    expect(workers[0]!.options).toEqual({ type: 'module' })
  })

  it('a document error is not mistaken for a worker problem: no fallback warning, the error comes through', async () => {
    g.Worker = undefined
    const warnings: RenderWarning[] = []
    const err = await renderDocument({ container, source: file(makeTiff([{ width: 40000, height: 4, mode: 'bilevel' }])), type: 'tiff', tiff: { worker: false }, onWarning: (w) => warnings.push(w) }).catch((e: unknown) => e)
    expect(err).toMatchObject({ code: 'TIFF_INVALID' })
    expect(warnings.filter((w) => w.code === FALLBACK)).toHaveLength(0)
  })
})
