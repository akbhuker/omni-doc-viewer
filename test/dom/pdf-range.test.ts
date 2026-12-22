/**
 * The PDF renderer with a range-loaded document, against a fake `pdfjs-dist` (so the expectations are about what WE
 * hand the engine and do with its requests) and a fake `fetch` (a file served in pieces).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

interface FakeState {
  getDocumentArgs: any[]
  loadingTask: any
  /** Called with the transport once pdf.js would have started (after `transportReady`); returns when the document "opens". */
  onTransport: ((range: any) => Promise<void> | void) | undefined
  getData: ReturnType<typeof vi.fn>
}
const state: FakeState = { getDocumentArgs: [], loadingTask: null, onTransport: undefined, getData: vi.fn() }

vi.mock('pdfjs-dist', () => {
  const page = {
    getViewport: ({ scale }: { scale: number }) => ({ width: 612 * scale, height: 792 * scale, scale }),
    render: () => ({ promise: Promise.resolve(), cancel() {} }),
    streamTextContent: () => new ReadableStream({ start: (c) => c.close() }),
    getTextContent: async () => ({ items: [] }),
    getAnnotations: async () => [],
    cleanup() {},
    userUnit: 1,
  }
  class PDFDataRangeTransport {
    listener: ((m: any) => void) | undefined
    constructor(
      public length: number,
      public initialData: Uint8Array,
      public progressiveDone = false,
      public contentDispositionFilename: string | null = null,
    ) {}
    onDataRange(begin: number, chunk: Uint8Array) {
      this.listener?.({ type: 'range', begin, chunk })
    }
    transportReady(l: (m: any) => void) {
      this.listener = l
    }
    requestDataRange(_b: number, _e: number) {}
    abort() {}
  }
  return {
    version: '6.3.289',
    GlobalWorkerOptions: { workerSrc: '/w.mjs', workerPort: null },
    PasswordResponses: { NEED_PASSWORD: 1, INCORRECT_PASSWORD: 2 },
    PDFDataRangeTransport,
    TextLayer: class {
      constructor(_o: unknown) {}
      async render() {}
      update() {}
    },
    AnnotationLayer: class {
      constructor(_o: unknown) {}
      async render() {}
    },
    getDocument: (params: any) => {
      state.getDocumentArgs.push(params)
      const task: any = { onPassword: undefined, destroy: vi.fn(async () => {}) }
      const pdf = { numPages: 1, getPage: async () => page, getData: state.getData }
      task.promise = new Promise((resolve) => {
        if (!params.range) return queueMicrotask(() => resolve(pdf))
        // What pdf.js does with a range transport: announce a listener, then ask for ranges.
        params.range.transportReady(() => {})
        Promise.resolve(state.onTransport?.(params.range)).then(() => resolve(pdf))
      })
      state.loadingTask = task
      return task
    },
  }
})

import { renderDocument } from '../../src/core/render'
import { registerRenderer } from '../../src/core/registry'
import { setPdfWorkerSrc } from '../../src/core/renderers/pdf'

const TOTAL = 3_000_000
const CHUNK = 262_144
const URL_ = 'https://files.example.com/big.pdf'
const FILE = new Uint8Array(TOTAL)
FILE.set(new TextEncoder().encode('%PDF-1.7\n'), 0)
for (let i = 20; i < TOTAL; i++) FILE[i] = i % 251

/** A server that honours Range for FILE; `log` records what was asked. */
function serve(log: Array<{ range: string | null; signal: AbortSignal | null | undefined }> = [], opts: { slow?: boolean } = {}) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (_u, init) => {
    const range = new Headers(init?.headers).get('Range')
    log.push({ range, signal: init?.signal })
    if (!range) return new Response(FILE, { status: 200, headers: { 'Content-Type': 'application/pdf' } })
    const m = /bytes=(\d+)-(\d+)/.exec(range)!
    const a = Number(m[1])
    const b = Math.min(Number(m[2]), TOTAL - 1)
    if (opts.slow && a > 0) {
      await new Promise((_r, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))))
    }
    return new Response(FILE.slice(a, b + 1), {
      status: 206,
      headers: { 'Content-Range': `bytes ${a}-${b}/${TOTAL}`, 'Content-Type': 'application/pdf' },
    })
  })
}

beforeEach(() => {
  state.getDocumentArgs = []
  state.onTransport = undefined
  state.getData = vi.fn(async () => FILE.slice())
  setPdfWorkerSrc('/test-worker.mjs')
})
afterEach(() => vi.restoreAllMocks())

const mount = () => document.createElement('div')

describe('pdf renderer: a document read in pieces', () => {
  it('hands pdf.js a range transport (no data), with the first piece, the total, whole-range delivery and no background download', async () => {
    serve()
    const r = await renderDocument({ container: mount(), source: URL_ })
    const args = state.getDocumentArgs[0]
    expect(args.data).toBeUndefined()
    expect(args.range.length).toBe(TOTAL)
    expect(args.range.initialData.byteLength).toBe(CHUNK)
    expect(args.rangeChunkSize).toBe(CHUNK)
    expect(args.disableStream).toBe(true)
    expect(args.disableAutoFetch).toBe(true)
    r.destroy()
  })

  it('honours chunkSize and autoFetch', async () => {
    const log: any[] = []
    serve(log)
    const r = await renderDocument({ container: mount(), source: URL_, pdf: { rangeLoading: { chunkSize: 100_000, autoFetch: true } } })
    const args = state.getDocumentArgs[0]
    expect(log[0].range).toBe('bytes=0-99999')
    expect(args.rangeChunkSize).toBe(100_000)
    expect(args.range.initialData.byteLength).toBe(100_000)
    expect(args.disableAutoFetch).toBe(false)
    r.destroy()
  })

  it('does not expose partial bytes: `bytes` is unset and getBytes() asks pdf.js for the whole file', async () => {
    serve()
    const r = await renderDocument({ container: mount(), source: URL_ })
    expect(r.bytes).toBeUndefined()
    expect(r.filename).toBe('big.pdf')
    const all = await r.getBytes!()
    expect(state.getData).toHaveBeenCalledTimes(1)
    expect(all.byteLength).toBe(TOTAL)
    r.destroy()
  })

  it('answers pdf.js range requests with exactly those bytes, and reports progress against the total', async () => {
    const log: any[] = []
    serve(log)
    const progress = vi.fn()
    const got: Array<[number, number]> = []
    state.onTransport = async (range) => {
      const orig = range.onDataRange.bind(range)
      range.onDataRange = (b: number, c: Uint8Array) => {
        got.push([b, c.byteLength])
        orig(b, c)
      }
      range.requestDataRange(2_000_000, 2_262_144)
      await vi.waitFor(() => expect(got.length).toBe(1))
    }
    const r = await renderDocument({ container: mount(), source: URL_, onProgress: progress })
    expect(got).toEqual([[2_000_000, 262_144]])
    expect(log.map((l) => l.range)).toEqual([`bytes=0-${CHUNK - 1}`, 'bytes=2000000-2262143'])
    expect(progress).toHaveBeenLastCalledWith(CHUNK * 2, TOTAL)
    r.destroy()
  })

  it('never has more than 6 pieces in flight; the rest wait', async () => {
    let inFlight = 0
    let peak = 0
    const release: Array<() => void> = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_u, init) => {
      const range = new Headers(init?.headers).get('Range')!
      const m = /bytes=(\d+)-(\d+)/.exec(range)!
      const a = Number(m[1])
      const b = Number(m[2])
      if (a > 0) {
        inFlight++
        peak = Math.max(peak, inFlight)
        await new Promise<void>((r) => release.push(r))
        inFlight--
      }
      return new Response(FILE.slice(a, b + 1), { status: 206, headers: { 'Content-Range': `bytes ${a}-${b}/${TOTAL}`, 'Content-Type': 'application/pdf' } })
    })
    let delivered = 0
    state.onTransport = async (range) => {
      const orig = range.onDataRange.bind(range)
      range.onDataRange = (b: number, c: Uint8Array) => {
        delivered++
        orig(b, c)
      }
      for (let i = 1; i <= 10; i++) range.requestDataRange(i * CHUNK, (i + 1) * CHUNK)
      await vi.waitFor(() => expect(inFlight).toBe(6))
      while (delivered < 10) {
        release.splice(0).forEach((r) => r())
        await new Promise((r) => setTimeout(r, 5))
      }
    }
    const r = await renderDocument({ container: mount(), source: URL_ })
    expect(peak).toBe(6)
    expect(delivered).toBe(10)
    r.destroy()
  })

  it('destroy() cancels the pieces still in flight', async () => {
    const log: any[] = []
    serve(log, { slow: true })
    let requested!: () => void
    const ready = new Promise<void>((r) => (requested = r))
    state.onTransport = async (range) => {
      range.requestDataRange(1_000_000, 1_262_144)
      range.requestDataRange(2_000_000, 2_262_144)
      requested()
    }
    const r = await renderDocument({ container: mount(), source: URL_ })
    await ready
    const inflight = log.filter((l) => l.range !== `bytes=0-${CHUNK - 1}`)
    expect(inflight).toHaveLength(2)
    expect(inflight.every((l) => l.signal?.aborted === false)).toBe(true)
    r.destroy()
    expect(inflight.every((l) => l.signal?.aborted === true)).toBe(true)
  })

  it('the viewer\'s signal cancels the load that is waiting for a piece, and the render rejects with AbortError', async () => {
    const log: any[] = []
    serve(log, { slow: true })
    state.onTransport = async (range) => {
      range.requestDataRange(1_000_000, 1_262_144)
      await new Promise(() => {}) // pdf.js waiting for it
    }
    const ac = new AbortController()
    const p = renderDocument({ container: mount(), source: URL_, signal: ac.signal })
    await vi.waitFor(() => expect(log.length).toBe(2))
    ac.abort()
    await expect(p).rejects.toMatchObject({ name: 'AbortError' })
    expect(log[1].signal?.aborted).toBe(true)
    expect(state.loadingTask.destroy).toHaveBeenCalled()
  })

  it('a piece the server cannot give while the document opens is a load error (and the task is destroyed)', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_u, init) => {
      const range = new Headers(init?.headers).get('Range')!
      if (range.startsWith('bytes=0-')) return new Response(FILE.slice(0, CHUNK), { status: 206, headers: { 'Content-Range': `bytes 0-${CHUNK - 1}/${TOTAL}` } })
      return new Response('nope', { status: 403, statusText: 'Forbidden' })
    })
    const onError = vi.fn()
    state.onTransport = async (range) => {
      range.requestDataRange(1_000_000, 1_262_144)
      await new Promise(() => {})
    }
    const err = await renderDocument({ container: mount(), source: URL_, onError }).catch((e) => e)
    expect(err).toBeInstanceOf(Error)
    expect(err.message).toMatch(/403 Forbidden/)
    expect(onError).toHaveBeenCalledWith(err)
    expect(state.loadingTask.destroy).toHaveBeenCalled()
  })

  it('a piece that fails after the document is open is a warning (pdf/range-failed) and closes the document', async () => {
    let serveLater = true
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_u, init) => {
      const range = new Headers(init?.headers).get('Range')!
      if (range.startsWith('bytes=0-') || serveLater) return new Response(FILE.slice(0, CHUNK), { status: 206, headers: { 'Content-Range': `bytes 0-${CHUNK - 1}/${TOTAL}` } })
      return new Response('nope', { status: 403, statusText: 'Forbidden' })
    })
    let transport: any
    state.onTransport = (range) => {
      transport = range
    }
    const onWarning = vi.fn()
    const r = await renderDocument({ container: mount(), source: URL_, onWarning })
    serveLater = false
    transport.requestDataRange(1_000_000, 1_262_144)
    await vi.waitFor(() => expect(onWarning).toHaveBeenCalled())
    expect(onWarning.mock.calls[0]![0]).toMatchObject({ code: 'pdf/range-failed', format: 'pdf' })
    expect(onWarning.mock.calls[0]![0].message).toMatch(/403/)
    await vi.waitFor(() => expect(state.loadingTask.destroy).toHaveBeenCalled())
    r.destroy()
  })
})

describe('pdf renderer: when the whole file is downloaded as before', () => {
  it('rangeLoading: false sends no Range header and holds the bytes', async () => {
    const log: any[] = []
    serve(log)
    const r = await renderDocument({ container: mount(), source: URL_, pdf: { rangeLoading: false } })
    expect(log.map((l) => l.range)).toEqual([null])
    expect(state.getDocumentArgs[0].range).toBeUndefined()
    expect(state.getDocumentArgs[0].data.byteLength).toBe(TOTAL)
    expect(r.bytes?.byteLength).toBe(TOTAL)
    expect(r.getBytes).toBeUndefined()
    r.destroy()
  })

  it('a server that ignores Range: one request, the whole file, bytes kept', async () => {
    const log: any[] = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_u, init) => {
      log.push(new Headers(init?.headers).get('Range'))
      return new Response(FILE, { status: 200, headers: { 'Content-Type': 'application/pdf' } })
    })
    const r = await renderDocument({ container: mount(), source: URL_ })
    expect(log).toEqual([`bytes=0-${CHUNK - 1}`])
    expect(state.getDocumentArgs[0].range).toBeUndefined()
    expect(r.bytes?.byteLength).toBe(TOTAL)
    r.destroy()
  })

  it('a small PDF that fits in the first piece is a normal document', async () => {
    const small = FILE.slice(0, 5000)
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(small, { status: 206, headers: { 'Content-Range': 'bytes 0-4999/5000' } }))
    const r = await renderDocument({ container: mount(), source: URL_ })
    expect(state.getDocumentArgs[0].range).toBeUndefined()
    expect(r.bytes?.byteLength).toBe(5000)
    r.destroy()
  })

  it('File, bytes and data: sources never go near the network', async () => {
    const fetchSpy = serve()
    for (const source of [new File([FILE], 'a.pdf'), FILE.slice(), `data:application/pdf;base64,${btoa('%PDF-1.7 x')}`]) {
      const r = await renderDocument({ container: mount(), source })
      expect(state.getDocumentArgs.at(-1).range).toBeUndefined()
      expect(r.bytes).toBeDefined()
      r.destroy()
    }
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('a URL that says it is not a PDF (extension or `type`) is fetched plainly, with no Range header', async () => {
    const log: any[] = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_u, init) => {
      log.push(new Headers(init?.headers).get('Range'))
      return new Response('hello', { status: 200 })
    })
    const a = await renderDocument({ container: mount(), source: 'https://x.test/notes.txt' })
    const b = await renderDocument({ container: mount(), source: 'https://x.test/blob?id=1', type: 'text' })
    expect(log).toEqual([null, null])
    a.destroy()
    b.destroy()
  })

  it('a URL with no extension is probed; when it is not a PDF the file is fetched again, plainly', async () => {
    const log: any[] = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_u, init) => {
      const range = new Headers(init?.headers).get('Range')
      log.push(range)
      const text = new TextEncoder().encode('plain text '.repeat(40_000))
      return range
        ? new Response(text.slice(0, CHUNK), { status: 206, headers: { 'Content-Range': `bytes 0-${CHUNK - 1}/${text.length}` } })
        : new Response(text, { status: 200 })
    })
    const r = await renderDocument({ container: mount(), source: 'https://x.test/download?id=7' })
    expect(r.type).toBe('text')
    expect(log).toEqual([`bytes=0-${CHUNK - 1}`, null])
    expect(r.bytes!.byteLength).toBe(440_000)
    r.destroy()
  })

  it('a renderer you registered for "pdf" expects the whole file: no Range header, no partial bytes', async () => {
    const log: any[] = []
    serve(log)
    const seen: any[] = []
    const unregister = registerRenderer('pdf', async () => ({
      render: async (input: any) => {
        seen.push(input)
        return { type: 'pdf', meta: { type: 'pdf' }, destroy() {} } as any
      },
    }))
    try {
      const r = await renderDocument({ container: mount(), source: URL_ })
      expect(log.map((l) => l.range)).toEqual([null])
      expect(seen[0].bytes.byteLength).toBe(TOTAL)
      expect(seen[0].range).toBeUndefined()
      r.destroy()
    } finally {
      unregister()
    }
  })
})
