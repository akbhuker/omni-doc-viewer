import { describe, it, expect, afterEach, vi } from 'vitest'
import { createEngine } from '../../src/core/renderers/tiff/engine'
import { createHost, utifOf } from '../../src/core/renderers/tiff/host'
import { serve, type ScopeLike } from '../../src/core/renderers/tiff/protocol'
import { FakeTiffWorker } from '../helpers/fake-tiff-worker'
import { makeTiff } from '../helpers/tiff-fixtures'

const g = globalThis as unknown as { Worker?: unknown }
afterEach(() => {
  delete g.Worker
  FakeTiffWorker.instances = []
})

const tiff = (pages = 2) => makeTiff(Array.from({ length: pages }, (_, i) => ({ width: 6, height: 4, fill: [10 * (i + 1), 0, 0] })))

describe('tiff engine: starting', () => {
  it('uses the worker when it says hello, and answers calls through it', async () => {
    g.Worker = FakeTiffWorker
    const warn = vi.fn()
    const engine = await createEngine({ warn })
    expect(engine.mode).toBe('worker')
    const opened = await engine.open(tiff())
    expect(opened.pages).toHaveLength(2)
    expect(opened.pages[0]).toMatchObject({ width: 6, height: 4, displayWidth: 6, displayHeight: 4 })
    expect(warn).not.toHaveBeenCalled()
    engine.dispose()
  })

  it('falls back to the page, with a warning, when there is no Worker', async () => {
    const warn = vi.fn()
    const engine = await createEngine({ warn })
    expect(engine.mode).toBe('main')
    expect(warn).toHaveBeenCalledWith(expect.objectContaining({ code: 'tiff/worker-fallback', details: expect.objectContaining({ reason: expect.stringMatching(/not available/) }) }))
    expect((await engine.open(tiff())).pages).toHaveLength(2) // the page-side engine works
  })

  it('does not warn when asked not to use a worker, and never creates one', async () => {
    g.Worker = FakeTiffWorker
    const warn = vi.fn()
    const engine = await createEngine({ worker: false, warn })
    expect(engine.mode).toBe('main')
    expect(warn).not.toHaveBeenCalled()
    expect(FakeTiffWorker.instances).toHaveLength(0)
  })

  it('falls back when the constructor throws (CSP, file://)', async () => {
    g.Worker = class {
      constructor() {
        throw new Error('Refused to create a worker from file:')
      }
    }
    const warn = vi.fn()
    expect((await createEngine({ warn })).mode).toBe('main')
    expect(warn.mock.calls[0]![0].message).toMatch(/Refused to create a worker from file:/)
  })

  it('falls back when the worker script fails to load (error event) and stops it', async () => {
    const terminate = vi.fn()
    g.Worker = class {
      onerror: ((e: { message: string; preventDefault(): void }) => void) | null = null
      terminate = terminate
      constructor() {
        setTimeout(() => this.onerror?.({ message: 'Failed to fetch module', preventDefault() {} }))
      }
      postMessage() {}
    }
    const warn = vi.fn()
    expect((await createEngine({ warn })).mode).toBe('main')
    expect(warn.mock.calls[0]![0].details.reason).toBe('Failed to fetch module')
    expect(terminate).toHaveBeenCalled()
  })

  it('falls back when the worker never says hello', async () => {
    const terminate = vi.fn()
    g.Worker = class {
      terminate = terminate
      postMessage() {}
    }
    const warn = vi.fn()
    expect((await createEngine({ warn, helloTimeoutMs: 20 })).mode).toBe('main')
    expect(warn.mock.calls[0]![0].details.reason).toMatch(/did not start/)
    expect(terminate).toHaveBeenCalled()
  })

  it('falls back when the worker says it cannot load utif2', async () => {
    g.Worker = class {
      onmessage: ((e: { data: unknown }) => void) | null = null
      constructor() {
        setTimeout(() => this.onmessage?.({ data: { hello: 'failed', message: 'Failed to resolve module specifier "utif2"' } }))
      }
      terminate() {}
      postMessage() {}
    }
    const warn = vi.fn()
    expect((await createEngine({ warn })).mode).toBe('main')
    expect(warn.mock.calls[0]![0].details.reason).toMatch(/utif2/)
  })

  it('passes an explicit worker URL to the Worker constructor as a module worker', async () => {
    const seen: unknown[][] = []
    g.Worker = class extends FakeTiffWorker {
      constructor(...args: unknown[]) {
        super(...args)
        seen.push(args)
      }
    }
    const engine = await createEngine({ workerSrc: '/hosted/tiff.worker.standalone.js', warn: vi.fn() })
    expect(seen[0]).toEqual(['/hosted/tiff.worker.standalone.js', { type: 'module' }])
    engine.dispose()
  })
})

describe('tiff engine: calls', () => {
  it('terminates the worker on dispose and rejects calls still waiting with an AbortError', async () => {
    g.Worker = FakeTiffWorker
    const engine = await createEngine({ warn: vi.fn() })
    const waiting = engine.open(tiff())
    engine.dispose()
    await expect(waiting).rejects.toMatchObject({ name: 'AbortError' })
    await expect(engine.decode(0)).rejects.toMatchObject({ name: 'AbortError' })
    expect(FakeTiffWorker.instances[0]!.terminated).toBe(true)
  })

  it('stops starting when the signal aborts before the hello', async () => {
    g.Worker = class {
      terminate() {}
      postMessage() {}
    }
    const ac = new AbortController()
    const started = createEngine({ warn: vi.fn(), signal: ac.signal })
    ac.abort()
    await expect(started).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('terminates the worker when the signal aborts later', async () => {
    g.Worker = FakeTiffWorker
    const ac = new AbortController()
    const engine = await createEngine({ warn: vi.fn(), signal: ac.signal })
    ac.abort()
    expect(FakeTiffWorker.instances[0]!.terminated).toBe(true)
    await expect(engine.decode(0)).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('rebuilds a RenderError from the worker, with its code, format and details', async () => {
    g.Worker = FakeTiffWorker
    const engine = await createEngine({ warn: vi.fn() })
    const err = await engine.open(makeTiff([{ width: 40000, height: 4, mode: 'bilevel' }])).catch((e: unknown) => e)
    expect(err).toMatchObject({ name: 'RenderError', code: 'TIFF_INVALID', format: 'tiff', details: { width: 40000, height: 4 } })
    engine.dispose()
    const notTiff = await createEngine({ warn: vi.fn() })
    await expect(notTiff.open(new TextEncoder().encode('not a tiff at all'))).rejects.toMatchObject({ code: 'TIFF_INVALID' })
    notTiff.dispose()
  })

  it('gives the worker a copy of the file that moves, and leaves the caller its own bytes', async () => {
    g.Worker = FakeTiffWorker
    const engine = await createEngine({ warn: vi.fn() })
    const mine = tiff()
    await engine.open(mine)
    expect(mine.byteLength).toBeGreaterThan(0)
    expect(FakeTiffWorker.instances[0]!.received[0]!.args[0]).toMatchObject({ bytes: expect.any(Uint8Array) })
    engine.dispose()
  })

  it('never detaches a shared pool: a Node Buffer is copied, not sliced into a view', async () => {
    g.Worker = FakeTiffWorker
    const engine = await createEngine({ warn: vi.fn() })
    const pool = Buffer.concat([Buffer.alloc(100), Buffer.from(tiff()), Buffer.alloc(100)])
    const view = pool.subarray(100, pool.length - 100) // what a Buffer slice is: a window onto the pool
    const before = pool.buffer.byteLength
    await engine.open(view)
    expect(pool.buffer.byteLength).toBe(before)
    expect(view.byteLength).toBeGreaterThan(0)
    engine.dispose()
  })

  it('stops the hello timer when the signal aborts', async () => {
    vi.useFakeTimers()
    try {
      g.Worker = class {
        terminate() {}
        postMessage() {}
      }
      const ac = new AbortController()
      const started = createEngine({ warn: vi.fn(), signal: ac.signal })
      ac.abort()
      await expect(started).rejects.toMatchObject({ name: 'AbortError' })
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('when the worker dies after its hello, the page decodes the remaining pages, with one warning', async () => {
    g.Worker = FakeTiffWorker
    const warn = vi.fn()
    const engine = await createEngine({ warn })
    await engine.open(tiff(3))
    const worker = FakeTiffWorker.instances[0]!
    const waiting = engine.decode(1) // on its way when the worker dies
    worker.onerror?.({ message: 'out of memory', preventDefault() {} })
    expect(await waiting).toMatchObject({ ok: true })
    expect(engine.mode).toBe('main')
    expect(await engine.decode(2)).toMatchObject({ ok: true })
    expect(await engine.decode(0)).toMatchObject({ ok: true })
    expect(worker.terminated).toBe(true)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn).toHaveBeenCalledWith(expect.objectContaining({ code: 'tiff/worker-fallback', details: expect.objectContaining({ reason: 'out of memory' }) }))
    engine.dispose()
  })

  it('when the worker dies while the file is opened, the page opens it', async () => {
    g.Worker = FakeTiffWorker
    const warn = vi.fn()
    const engine = await createEngine({ warn })
    const opening = engine.open(tiff(2))
    FakeTiffWorker.instances[0]!.onerror?.({ message: 'killed', preventDefault() {} })
    expect((await opening).pages).toHaveLength(2)
    expect(await engine.decode(1)).toMatchObject({ ok: true })
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('rejects the waiting call when a reply cannot be read, so the queue does not stall', async () => {
    g.Worker = class {
      onmessage: ((e: { data: unknown }) => void) | null = null
      onmessageerror: (() => void) | null = null
      constructor() {
        setTimeout(() => this.onmessage?.({ data: { hello: 'ready' } }))
      }
      terminate() {}
      postMessage() {
        setTimeout(() => this.onmessageerror?.())
      }
    }
    const engine = await createEngine({ warn: vi.fn() })
    await expect(engine.decode(0)).rejects.toThrow(/could not read/)
    expect(engine.mode).toBe('worker') // the worker itself is fine
    engine.dispose()
  })
})

describe('tiff host', () => {
  const makeHost = () => createHost(async () => utifOf(await import('utif2')))

  it('scans on open and decodes a page to RGBA on request', async () => {
    const { api } = makeHost()
    const opened = await api.open({ bytes: tiff() })
    expect(opened).toMatchObject({ skipped: 0, chainBroken: false, tooMany: false })
    const page = await api.decode(1)
    expect(page.ok).toBe(true)
    if (!page.ok) return
    expect([page.width, page.height, page.rgba.byteLength]).toEqual([6, 4, 6 * 4 * 4])
    expect(Array.from(new Uint8Array(page.rgba, 0, 4))).toEqual([20, 0, 0, 255])
  })

  it('decodes CMYK pages where there is no `window` (a worker): utif2 looks at window.UDOC for them', async () => {
    delete (globalThis as { window?: unknown }).window // Node has none (and earlier tests may have shimmed it): the situation of a worker
    expect(typeof window).toBe('undefined')
    const { api } = makeHost()
    await api.open({ bytes: makeTiff([{ width: 4, height: 4, mode: 'cmyk', fill: [0, 0, 0, 255] }]) })
    const page = await api.decode(0)
    expect(page.ok, JSON.stringify(page.ok ? '' : page)).toBe(true)
  })

  it('decodes a page as often as asked and in any order (nothing is cached across calls)', async () => {
    const { api } = makeHost()
    await api.open({ bytes: tiff(3) })
    const reds = async (i: number) => {
      const r = await api.decode(i)
      return r.ok ? new Uint8Array(r.rgba)[0] : -1
    }
    expect([await reds(2), await reds(0), await reds(2), await reds(1)]).toEqual([30, 10, 30, 20])
  })

  it('keeps the safety limits: absurd sizes are refused when the file is opened', async () => {
    const { api } = makeHost()
    await expect(api.open({ bytes: makeTiff([{ width: 40000, height: 4, mode: 'bilevel' }]) })).rejects.toMatchObject({ code: 'TIFF_INVALID' })
    await expect(api.open({ bytes: makeTiff([{ width: 20000, height: 20000, mode: 'bilevel' }]) })).rejects.toMatchObject({ code: 'TIFF_INVALID' })
    await expect(api.open({ bytes: new TextEncoder().encode('definitely not a tiff') })).rejects.toMatchObject({ code: 'TIFF_INVALID' })
  })

  it('reports a page it must not decode as data, without handing it to utif2', async () => {
    const { api } = makeHost()
    const opened = await api.open({ bytes: makeTiff([{ width: 8, height: 8 }, { width: 8, height: 8, extra: [[259, 3, 1, 34712]] }, { width: 8, height: 8, extra: [[284, 3, 1, 2]] }]) })
    expect(opened.pages[0]!.error).toBeUndefined()
    expect(opened.pages[1]).toMatchObject({ error: 'Unsupported TIFF compression (34712).', problem: { key: 'tiffUnsupportedCompression', compression: 34712 } })
    expect(opened.pages[2]).toMatchObject({ problem: { key: 'tiffPlanar' } })
    expect(await api.decode(1)).toMatchObject({ ok: false, reason: 'Unsupported TIFF compression (34712).' })
    expect(await api.decode(0)).toMatchObject({ ok: true })
  })

  it('turns a decoder crash into a page failure with the decoder text', async () => {
    const t = makeTiff([{ width: 8, height: 8 }])
    const host = createHost(async () => ({
      decodeImage() {
        throw new Error('boom from the decoder')
      },
      toRGBA8: () => new Uint8Array(0),
    }))
    await host.api.open({ bytes: t })
    expect(await host.api.decode(0)).toEqual({ ok: false, reason: 'boom from the decoder', problem: { key: 'text', text: 'boom from the decoder' } })
  })

  it('rejects a decode before open, or of a page that does not exist', async () => {
    const { api } = makeHost()
    await expect(api.decode(0)).rejects.toThrow(/no page/)
    await api.open({ bytes: tiff() })
    await expect(api.decode(9)).rejects.toThrow(/no page 9/)
  })

  it('transfers (not copies) the pixels of a reply, and ignores requests without an id', async () => {
    const host = makeHost()
    const sent: Array<{ message: any; transfer?: Transferable[] }> = []
    const scope: ScopeLike = { onmessage: null, postMessage: (message, transfer) => void sent.push({ message, transfer }) }
    serve(host.api, scope, host.preload())
    scope.onmessage!({ data: { id: 1, method: 'open', args: [{ bytes: tiff() }] } })
    scope.onmessage!({ data: { nonsense: true } })
    await vi.waitFor(() => expect(sent.some((s) => s.message.id === 1)).toBe(true))
    scope.onmessage!({ data: { id: 2, method: 'decode', args: [0] } })
    await vi.waitFor(() => expect(sent.some((s) => s.message.id === 2)).toBe(true))
    const reply = sent.find((s) => s.message.id === 2)!
    expect(reply.transfer).toEqual([reply.message.result.rgba])
    expect(sent[0]!.message).toEqual({ hello: 'ready' })
  })
})

describe('tiff host: a decoder that did not load', () => {
  it('says so when the hello is due (the page then decodes itself), instead of failing every page', async () => {
    const host = createHost(async () => ({}) as never)
    await expect(host.preload()).rejects.toThrow(/did not load as expected/)
  })
})
