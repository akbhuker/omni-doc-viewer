import { describe, it, expect, afterEach, vi } from 'vitest'
import { createEngine } from '../../src/core/renderers/xlsx/engine'
import { createHost } from '../../src/core/renderers/xlsx/host'
import { CELL_SEP } from '../../src/core/renderers/xlsx/protocol'
import { FakeXlsxWorker } from '../helpers/fake-xlsx-worker'
import { makeWorkbook } from '../helpers/xlsx-fixtures'

const g = globalThis as unknown as { Worker?: unknown }
afterEach(() => {
  delete g.Worker
  FakeXlsxWorker.instances = []
})

const open = (bytes = makeWorkbook([{ name: 'S', rows: [['a', 1]] }])) => ({ bytes, maxRows: 1000, showHiddenSheets: false, showHiddenCells: false })

describe('xlsx engine: starting', () => {
  it('uses the worker when it says hello, and answers calls through it', async () => {
    g.Worker = FakeXlsxWorker
    const warn = vi.fn()
    const engine = await createEngine({ warn })
    expect(engine.mode).toBe('worker')
    const opened = await engine.call('open', open())
    expect(opened.sheets).toEqual([{ name: 'S', hidden: false }])
    expect(warn).not.toHaveBeenCalled()
    engine.dispose()
  })

  it('falls back to the page, with a warning, when there is no Worker', async () => {
    const warn = vi.fn()
    const engine = await createEngine({ warn })
    expect(engine.mode).toBe('main')
    expect(warn).toHaveBeenCalledWith(expect.objectContaining({ code: 'xlsx/worker-fallback', details: expect.objectContaining({ reason: expect.stringMatching(/not available/) }) }))
    expect((await engine.call('open', open())).sheets).toHaveLength(1) // the page-side engine works
  })

  it('does not warn when asked not to use a worker, and never creates one', async () => {
    g.Worker = FakeXlsxWorker
    const warn = vi.fn()
    const engine = await createEngine({ worker: false, warn })
    expect(engine.mode).toBe('main')
    expect(warn).not.toHaveBeenCalled()
    expect(FakeXlsxWorker.instances).toHaveLength(0)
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

  it('falls back when the worker says it cannot load SheetJS', async () => {
    g.Worker = class {
      onmessage: ((e: { data: unknown }) => void) | null = null
      constructor() {
        setTimeout(() => this.onmessage?.({ data: { hello: 'failed', message: 'Failed to resolve module specifier "@e965/xlsx"' } }))
      }
      terminate() {}
      postMessage() {}
    }
    const warn = vi.fn()
    expect((await createEngine({ warn })).mode).toBe('main')
    expect(warn.mock.calls[0]![0].details.reason).toMatch(/@e965\/xlsx/)
  })

  it('passes an explicit worker URL to the Worker constructor as a module worker', async () => {
    const seen: unknown[][] = []
    g.Worker = class extends FakeXlsxWorker {
      constructor(...args: unknown[]) {
        super(...args)
        seen.push(args)
      }
    }
    const engine = await createEngine({ workerSrc: '/hosted/xlsx.worker.standalone.js', warn: vi.fn() })
    expect(seen[0]).toEqual(['/hosted/xlsx.worker.standalone.js', { type: 'module' }])
    engine.dispose()
  })
})

describe('xlsx engine: calls', () => {
  it('terminates the worker on dispose and rejects calls still waiting with an AbortError', async () => {
    g.Worker = FakeXlsxWorker
    const engine = await createEngine({ warn: vi.fn() })
    const waiting = engine.call('open', open())
    engine.dispose()
    await expect(waiting).rejects.toMatchObject({ name: 'AbortError' })
    await expect(engine.call('layout', 0)).rejects.toMatchObject({ name: 'AbortError' })
    expect(FakeXlsxWorker.instances[0]!.terminated).toBe(true)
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

  it('rebuilds RenderErrors from the worker, details and cause included', async () => {
    g.Worker = FakeXlsxWorker
    const engine = await createEngine({ warn: vi.fn() })
    const err = await engine.call('open', { ...open(), limits: { maxUncompressedBytes: 10 } }).catch((e: unknown) => e)
    expect(err).toMatchObject({ name: 'RenderError', code: 'ARCHIVE_TOO_LARGE', format: 'xlsx' })
    expect((err as Error).message).toMatch(/inflate|unpack|larger|limit/i)
    engine.dispose()
  })

  it('on the page, errors arrive as they were thrown', async () => {
    const engine = await createEngine({ worker: false, warn: vi.fn() })
    const err = await engine.call('open', { ...open(), limits: { maxUncompressedBytes: 10 } }).catch((e: unknown) => e)
    expect(err).toMatchObject({ name: 'RenderError', code: 'ARCHIVE_TOO_LARGE' })
  })
})

describe('xlsx host: packed row chunks', () => {
  it('packs rows into one string with offsets, 1-based cell descriptors and link targets', async () => {
    const { api } = createHost(() => import('@e965/xlsx'))
    const bytes = makeWorkbook([{ name: 'S', rows: [['a', 'b', 3], ['', 'x y', true]], links: { A1: 'https://x.test' } }])
    await api.open(open(bytes))
    const layout = await api.layout(0)
    expect(layout).toMatchObject({ rowCount: 2, colCount: 3, header: ['A', 'B', 'C'] })
    const chunk = await api.rows(0, 0)
    expect(chunk.start).toBe(0)
    expect(chunk.count).toBe(2)
    expect(chunk.starts).toBeInstanceOf(Uint32Array)
    const rows = Array.from({ length: chunk.count }, (_, i) => chunk.text.slice(chunk.starts[i], chunk.starts[i + 1]).split(CELL_SEP))
    expect(rows).toEqual([
      ['a', 'b', '3'],
      ['', 'x y', 'TRUE'],
    ])
    // number right-aligned, boolean centred; text has no descriptor
    const align = (r: number, c: number) => chunk.descs[chunk.meta![r * 3 + c]! - 1]?.align
    expect(align(0, 2)).toBe('right')
    expect(align(1, 2)).toBe('center')
    expect(align(0, 0)).toBeUndefined()
    expect(chunk.links).toEqual([0, 'https://x.test'])
  })

  it('never lets a cell carry the cell separator (legacy formats can)', async () => {
    const { api } = createHost(() => import('@e965/xlsx'))
    await api.open(open(makeWorkbook([{ name: 'S', rows: [[`a${CELL_SEP}b`, 'c']] }])))
    const chunk = await api.rows(0, 0)
    expect(chunk.text.split(CELL_SEP)).toEqual(['a b', 'c'])
  })

  it('chunks long sheets: every chunk but the last holds chunkRows rows, and chunks past the end are empty', async () => {
    const { api } = createHost(() => import('@e965/xlsx'))
    const rows = Array.from({ length: 2500 }, (_, r) => [r])
    await api.open({ ...open(makeWorkbook([{ name: 'S', rows }])), maxRows: 5000 })
    const { chunkRows, rowCount } = await api.layout(0)
    expect(rowCount).toBe(2500)
    expect(chunkRows).toBe(1000)
    const last = await api.rows(0, 2)
    expect(last).toMatchObject({ start: 2000, count: 500 })
    expect((await api.rows(0, 3)).count).toBe(0)
  })

  it('scan finds matches over all sheets, can be capped, and a cancelled scan returns nothing', async () => {
    const { api } = createHost(() => import('@e965/xlsx'))
    await api.open(open(makeWorkbook([{ name: 'A', rows: [['apple', 'fig']] }, { name: 'B', rows: [['an Apple']] }])))
    expect((await api.scan(1, 'apple', {}, 100)).map((m) => [m.sheet, m.row, m.col])).toEqual([[0, 0, 0], [1, 0, 0]])
    expect(await api.scan(2, 'apple', {}, 1)).toHaveLength(1)
    const pending = api.scan(3, 'apple', {}, 100)
    await api.cancel(3)
    expect(await pending).toEqual([])
  })
})
