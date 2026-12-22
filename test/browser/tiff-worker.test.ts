/**
 * The TIFF worker in a real browser: pages decoded in the worker look exactly like pages decoded on the page, the worker
 * is stopped with the viewer (or the document, or the abort), and a worker that cannot start falls back to the page.
 * Timing (the page stays responsive while a big page decodes) is in tiff-worker.perf.test.ts.
 */
import { describe, it, expect, afterEach, vi } from 'vitest'
import { createViewer, renderDocument } from '../../src/core'
import type { RenderResult, RenderWarning } from '../../src/core'
import { makeTiff, type TiffPageSpec } from '../helpers/tiff-fixtures'
import bigUrl from '../fixtures/generated/big.tiff?url'

const NativeWorker = Worker
let created: Worker[] = []
let terminated: Worker[] = []
let sent: string[] = []
/** Called right after the page posted a request (`open`, `decode:3`) to a worker: lets a test act at an exact moment. */
let onSend: ((request: string) => void) | undefined
/** Called right after a Worker was created, before it can say hello. */
let onCreate: (() => void) | undefined
let scrollers: HTMLElement[] = []
let results: RenderResult[] = []

/** Records every Worker the library starts, every one it terminates and every decode it is asked for. */
function spyOnWorkers(): void {
  created = []
  terminated = []
  sent = []
  globalThis.Worker = class extends NativeWorker {
    constructor(url: string | URL, options?: WorkerOptions) {
      super(url, options)
      created.push(this)
      onCreate?.()
      const terminate = this.terminate.bind(this)
      this.terminate = () => {
        terminated.push(this)
        terminate()
      }
      const post = this.postMessage.bind(this) as (m: unknown, t?: Transferable[]) => void
      this.postMessage = ((message: { method?: string; args?: unknown[] }, transfer?: Transferable[]) => {
        const name = message?.method ? (message.method === 'decode' ? `decode:${message.args?.[0]}` : message.method) : undefined
        if (name) sent.push(name)
        post(message, transfer)
        if (name) onSend?.(name)
      }) as typeof this.postMessage
    }
  } as typeof Worker
}

afterEach(() => {
  for (const r of results) r.destroy()
  for (const s of scrollers) s.remove()
  results = []
  scrollers = []
  globalThis.Worker = NativeWorker
  onSend = undefined
  onCreate = undefined
  vi.restoreAllMocks()
})

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** A tall scroller, so every page of a small file is near the viewport and gets decoded. */
function mount(height = 6000): { scroller: HTMLDivElement; host: HTMLDivElement } {
  const scroller = document.createElement('div')
  scroller.style.cssText = `width:600px;height:${height}px;overflow-y:auto`
  const host = document.createElement('div')
  scroller.appendChild(host)
  document.body.appendChild(scroller)
  scrollers.push(scroller)
  return { scroller, host }
}

async function open(source: Uint8Array | File, tiff: { worker?: boolean; workerSrc?: string } = {}, height?: number) {
  const warnings: RenderWarning[] = []
  const { host } = mount(height)
  const file = source instanceof File ? source : new File([source.slice()], 'scan.tiff')
  const result = await renderDocument({ container: host, source: file, tiff, onWarning: (w) => warnings.push(w) })
  results.push(result)
  return { host, result, warnings }
}

const canvases = (host: HTMLElement) => Array.from(host.querySelectorAll<HTMLCanvasElement>('canvas'))
/** How many pages are drawn. Asserted as a number: a failed assertion on the canvases themselves would try to send them (and their pixels) to the test runner. */
const drawn = (host: HTMLElement) => host.querySelectorAll('canvas').length
async function allDecoded(host: HTMLElement, pages: number, timeout = 90_000): Promise<HTMLCanvasElement[]> {
  try {
    await vi.waitFor(() => expect(drawn(host)).toBe(pages), { timeout })
  } catch (e) {
    const note = host.querySelector('.odv-tiff-error')?.textContent
    throw Object.assign(new Error(`${drawn(host)} of ${pages} pages drawn after ${timeout} ms${note ? `; a page says: ${note}` : ''}`), { cause: e })
  }
  return canvases(host)
}

/** First difference between two canvases, as text (or `undefined` when they are the same), read in bands so big pages stay cheap. */
function difference(a: HTMLCanvasElement, b: HTMLCanvasElement): string | undefined {
  if (a.width !== b.width || a.height !== b.height) return `size ${a.width}x${a.height} vs ${b.width}x${b.height}`
  const band = Math.max(1, Math.floor(2_000_000 / a.width))
  const ca = a.getContext('2d')!
  const cb = b.getContext('2d')!
  for (let y = 0; y < a.height; y += band) {
    const h = Math.min(band, a.height - y)
    const da = ca.getImageData(0, y, a.width, h).data
    const db = cb.getImageData(0, y, b.width, h).data
    for (let i = 0; i < da.length; i++) if (da[i] !== db[i]) return `pixel ${(i >> 2) % a.width},${y + Math.floor((i >> 2) / a.width)} channel ${i & 3}: ${da[i]} vs ${db[i]}`
  }
  return undefined
}

/** A 32-bit hash of every band of 200 rows, so two big canvases can be compared without holding both. */
function fingerprint(canvas: HTMLCanvasElement): number[] {
  const ctx = canvas.getContext('2d')!
  const out: number[] = []
  for (let y = 0; y < canvas.height; y += 200) {
    const px = new Uint32Array(ctx.getImageData(0, y, canvas.width, Math.min(200, canvas.height - y)).data.buffer)
    let h = 2166136261
    for (let i = 0; i < px.length; i++) h = Math.imul(h ^ px[i]!, 16777619)
    out.push(h >>> 0)
  }
  return out
}

const bigFile = async () => new Uint8Array(await (await fetch(bigUrl)).arrayBuffer())

describe('same pixels with and without the worker', () => {
  const rgb = (i: number): TiffPageSpec => ({ width: 40, height: 24, fill: [i * 30, 255 - i * 30, 90] })
  const cases: Array<[string, TiffPageSpec[], { bigEndian?: boolean }?]> = [
    ['colour pages', [rgb(1), rgb(2), rgb(3)]],
    ['big-endian colour', [rgb(4), rgb(5)], { bigEndian: true }],
    ['gray and PackBits', [{ width: 33, height: 17, mode: 'gray', fill: [77] }, { width: 33, height: 17, compression: 32773, fill: [1, 200, 3] }]],
    ['CMYK', [{ width: 20, height: 20, mode: 'cmyk', fill: [120, 40, 0, 30] }]],
    ['fax pages with non-square pixels', [{ width: 432, height: 286, mode: 'bilevel', xres: 204, yres: 98, resUnit: 2, fill: [1] }, { width: 100, height: 60, mode: 'bilevel', fill: [0] }]],
    ['every EXIF orientation', [1, 2, 3, 4, 5, 6, 7, 8].map((orientation) => ({ width: 30, height: 18, orientation, fill: [orientation * 25, 40, 200] }))],
  ]
  for (const [name, pages, opts] of cases) {
    it(`${name}: canvases, thumbnails and print output are identical`, async () => {
      const bytes = makeTiff(pages, opts)
      const w = await open(bytes, { worker: true })
      const p = await open(bytes, { worker: false })
      const [cw, cp] = [await allDecoded(w.host, pages.length), await allDecoded(p.host, pages.length)]
      cw.forEach((c, i) => expect(difference(c, cp[i]!), `page ${i + 1}`).toBeUndefined())
      expect(w.warnings.map((x) => x.code)).toEqual(p.warnings.map((x) => x.code))
      // Thumbnails and print markup come out of the same decode.
      const [tw, tp] = [await w.result.thumbnails!.render(0, { width: 90 }), await p.result.thumbnails!.render(0, { width: 90 })]
      expect(difference(tw.querySelector('canvas')!, tp.querySelector('canvas')!)).toBeUndefined()
      await Promise.all([w.result.preparePrint!(), p.result.preparePrint!()])
      expect(w.result.getPrintHtml!()).toBe(p.result.getPrintHtml!())
    })
  }

  it('draws a page bigger than one band (1.1 megapixels, every orientation) without a seam', async () => {
    const pages = [1, 2, 3, 4, 5, 6, 7, 8].map((orientation): TiffPageSpec => ({ width: 1100, height: 1000, orientation, fill: [10 * orientation, 200, 50] }))
    const { host } = await open(makeTiff(pages), { worker: true }, 20_000)
    const drawn = await allDecoded(host, 8)
    drawn.forEach((c, i) => {
      expect([c.width, c.height], `page ${i + 1}`).toEqual(i + 1 >= 5 ? [1000, 1100] : [1100, 1000])
      const { data } = c.getContext('2d')!.getImageData(0, 0, c.width, c.height)
      const want = [10 * (i + 1), 200, 50, 255]
      for (let p = 0; p < data.length; p += 4) {
        if (data[p] !== want[0] || data[p + 1] !== want[1] || data[p + 2] !== want[2] || data[p + 3] !== 255) {
          throw new Error(`page ${i + 1}: pixel ${(p >> 2) % c.width},${Math.floor(p / 4 / c.width)} is ${Array.from(data.slice(p, p + 4))}, want ${want}`)
        }
      }
    })
  })

  it('a 36-megapixel page and the small page after it are identical', async () => {
    const bytes = await bigFile()
    // One big canvas at a time (144 MB each): the two modes are compared by fingerprints of bands of rows.
    const run = async (worker: boolean) => {
      const { host, result } = await open(bytes, { worker }, 800)
      // The small second page is near the viewport too, so it may be drawn as well: take the first page's canvas.
      await vi.waitFor(() => expect(result.pages![0]!.querySelector('canvas') === null).toBe(false), { timeout: 90_000 })
      const first = result.pages![0]!.querySelector('canvas')
      const out = { size: [first!.width, first!.height], middle: Array.from(first!.getContext('2d')!.getImageData(3000, 3000, 1, 1).data), first: fingerprint(first!), second: [] as number[] }
      host.parentElement!.scrollTop = host.parentElement!.scrollHeight // the second page comes near; the first one may go
      await vi.waitFor(() => expect(result.pages![1]!.querySelector('canvas') === null).toBe(false), { timeout: 90_000 })
      out.second = fingerprint(result.pages![1]!.querySelector('canvas')!)
      result.destroy()
      return out
    }
    const withWorker = await run(true)
    const onPage = await run(false)
    expect(withWorker.size).toEqual([6000, 6000])
    expect(withWorker.middle).toEqual([(3000 >> 4) * 3 & 255, (3000 >> 4) * 3 & 255, 160, 255])
    expect(withWorker.first.length).toBeGreaterThan(10)
    expect(withWorker.first.every((h, i) => h === onPage.first[i])).toBe(true)
    expect(withWorker.second).toEqual(onPage.second)
    expect(withWorker).toEqual(onPage)
  }, 240_000)

  it('refuses the same files and shows the same message for the same bad pages', async () => {
    const bad = makeTiff([{ width: 8, height: 8 }, { width: 8, height: 8, extra: [[259, 3, 1, 34712]] }])
    const w = await open(bad, { worker: true })
    const p = await open(bad, { worker: false })
    await vi.waitFor(() => expect(w.host.querySelector('.odv-tiff-error')).not.toBeNull())
    await vi.waitFor(() => expect(p.host.querySelector('.odv-tiff-error')).not.toBeNull())
    expect(w.host.querySelector('.odv-tiff-error')!.textContent).toBe(p.host.querySelector('.odv-tiff-error')!.textContent)
    expect(w.warnings.map((x) => x.message)).toEqual(p.warnings.map((x) => x.message))
    for (const worker of [true, false]) {
      const err = await renderDocument({ container: mount().host, source: makeTiff([{ width: 40000, height: 4, mode: 'bilevel' }]), type: 'tiff', tiff: { worker } }).catch((e: unknown) => e)
      expect(err).toMatchObject({ name: 'RenderError', code: 'TIFF_INVALID', format: 'tiff', details: { width: 40000, height: 4 } })
    }
  })
})

describe('worker lifecycle', () => {
  it('starts a module worker, decodes only the pages near the viewport, and terminates it when the result is destroyed', async () => {
    spyOnWorkers()
    const pages = Array.from({ length: 60 }, (_, i) => ({ width: 80, height: 60, fill: [i * 4, 0, 0] }))
    const { host, result, warnings } = await open(makeTiff(pages), {}, 500)
    expect(created).toHaveLength(1)
    await vi.waitFor(() => expect(drawn(host)).toBeGreaterThan(0))
    expect(sent.filter((m) => m === 'open')).toHaveLength(1)
    expect(sent.filter((m) => m.startsWith('decode')).length).toBeLessThan(30) // not all 60
    expect(warnings.filter((w) => w.code === 'tiff/worker-fallback')).toHaveLength(0)
    expect(terminated).toHaveLength(0)
    result.destroy()
    expect(terminated).toEqual(created)
  })

  it('terminates the worker when another document replaces the TIFF in a viewer', async () => {
    spyOnWorkers()
    const { host } = mount(500)
    const viewer = createViewer({ host })
    await viewer.load(makeTiff([{ width: 40, height: 40 }]), { type: 'tiff' })
    expect(created).toHaveLength(1)
    expect(terminated).toHaveLength(0)
    await viewer.load(new TextEncoder().encode('# hello'), { type: 'markdown' })
    expect(terminated).toEqual(created)
    viewer.destroy()
  })

  it('stops a big decode that is under way: nothing is painted afterwards, nothing is reported as a failed page', async () => {
    spyOnWorkers()
    const bytes = await bigFile()
    const warnings: RenderWarning[] = []
    const { host } = mount(800)
    const result = await renderDocument({ container: host, source: new File([bytes.slice()], 'big.tiff'), onWarning: (w) => warnings.push(w) })
    results.push(result)
    await vi.waitFor(() => expect(sent).toContain('decode:0'), { timeout: 30_000 })
    expect(drawn(host)).toBe(0) // still working on the first page
    const before = [...sent]
    result.destroy()
    expect(terminated).toEqual(created)
    await wait(1500) // longer than the page takes to decode
    expect(drawn(host)).toBe(0)
    expect(sent).toEqual(before) // nothing was asked after the stop
    expect(warnings.filter((w) => w.code === 'tiff/page-failed')).toEqual([])
  }, 180_000)

  it('terminates the worker when the load is aborted while the file is scanned', async () => {
    spyOnWorkers()
    const bytes = await bigFile()
    const ac = new AbortController()
    onSend = (request) => {
      if (request === 'open') ac.abort() // the worker has the file and is scanning it
    }
    // Not `.rejects`: a render that wrongly finished would be sent to the test runner, file bytes and all.
    const outcome = await renderDocument({ container: mount().host, source: bytes, type: 'tiff', signal: ac.signal }).then(() => 'rendered', (e: unknown) => e)
    expect(outcome).toMatchObject({ name: 'AbortError' })
    expect(created).toHaveLength(1)
    expect(terminated).toEqual(created)
  })

  it('terminates the worker when the load is aborted while the worker is still starting', async () => {
    spyOnWorkers()
    const ac = new AbortController()
    onCreate = () => ac.abort() // the worker exists, and has not said hello
    const outcome = await renderDocument({ container: mount().host, source: makeTiff([{ width: 8, height: 8 }]), type: 'tiff', signal: ac.signal }).then(() => 'rendered', (e: unknown) => e)
    expect(outcome).toMatchObject({ name: 'AbortError' })
    expect(created).toHaveLength(1)
    expect(terminated).toEqual(created)
  })

  it('terminates the worker when the file is refused', async () => {
    spyOnWorkers()
    await expect(renderDocument({ container: mount().host, source: new TextEncoder().encode('definitely not a tiff'), type: 'tiff' })).rejects.toMatchObject({ code: 'TIFF_INVALID' })
    expect(created.length).toBeGreaterThan(0)
    expect(terminated).toEqual(created)
  })

  it('a page that scrolls away before its turn is never decoded', async () => {
    spyOnWorkers()
    const bytes = await bigFile() // the first page keeps the worker busy while the viewport moves on
    const { host, result } = await open(bytes, {}, 800)
    await vi.waitFor(() => expect(sent).toContain('decode:0'), { timeout: 30_000 })
    const scroller = host.parentElement!
    scroller.scrollTop = scroller.scrollHeight // the second page comes near, the first one goes
    await vi.waitFor(() => expect(result.pages![1]!.querySelector('canvas') === null).toBe(false), { timeout: 90_000 })
    expect(sent.filter((m) => m === 'decode:1')).toHaveLength(1)
  }, 180_000)
})

describe('when no worker can run', () => {
  const FALLBACK = 'tiff/worker-fallback'
  const small = () => makeTiff([{ width: 30, height: 20, fill: [10, 200, 30] }, { width: 30, height: 20, fill: [90, 20, 30] }])

  it('falls back to the page when the worker URL is not a script, with a warning, and cleans the worker up', async () => {
    spyOnWorkers()
    const { host, warnings } = await open(small(), { workerSrc: '/definitely/not/there.js' })
    expect(warnings.map((w) => w.code)).toContain(FALLBACK)
    expect(warnings.find((w) => w.code === FALLBACK)!.details).toMatchObject({ workerSrc: '/definitely/not/there.js' })
    await allDecoded(host, 2)
    expect(terminated).toEqual(created)
  })

  it('falls back when the browser refuses to create the worker (CSP, file://), and shows the pages', async () => {
    globalThis.Worker = class {
      constructor() {
        throw new DOMException('Refused to create a worker', 'SecurityError')
      }
    } as unknown as typeof Worker
    const { host, warnings } = await open(small())
    expect(warnings.find((w) => w.code === FALLBACK)?.message).toMatch(/Refused to create a worker/)
    const [a] = await allDecoded(host, 2)
    expect(Array.from(a!.getContext('2d')!.getImageData(5, 5, 1, 1).data)).toEqual([10, 200, 30, 255])
  })

  it('falls back when there is no Worker at all', async () => {
    ;(globalThis as { Worker?: unknown }).Worker = undefined
    const { host, warnings } = await open(small())
    expect(warnings.map((w) => w.code)).toContain(FALLBACK)
    await allDecoded(host, 2)
  })

  it('tiff.worker: false decodes on the page without starting a worker or warning', async () => {
    spyOnWorkers()
    const { host, warnings } = await open(small(), { worker: false })
    expect(created).toHaveLength(0)
    expect(warnings.filter((w) => w.code === FALLBACK)).toHaveLength(0)
    await allDecoded(host, 2)
  })
})
