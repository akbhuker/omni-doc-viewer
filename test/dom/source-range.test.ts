/**
 * Reading a URL in pieces: the single probing request, what it falls back to, and how every later piece is checked.
 * `fetch` is faked, so these tests are about what we send and what we do with every kind of answer.
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { normalizeSource } from '../../src/core/source'

const CHUNK = 1000
const TOTAL = 5000
const URL_ = 'https://files.example.com/big.pdf'
/** A "file": byte i is i % 251, so a wrongly placed slice is visible. */
const FILE: Uint8Array<ArrayBuffer> = Uint8Array.from({ length: TOTAL }, (_, i) => i % 251)
const slice = (a: number, b: number): Uint8Array<ArrayBuffer> => FILE.slice(a, b)

function partial(begin: number, end: number, headers: Record<string, string> = {}, body: Uint8Array<ArrayBuffer> = slice(begin, end)): Response {
  return new Response(body, {
    status: 206,
    headers: { 'Content-Range': `bytes ${begin}-${end - 1}/${TOTAL}`, 'Content-Type': 'application/pdf', ...headers },
  })
}
const whole = (headers: Record<string, string> = {}) =>
  new Response(FILE, { status: 200, headers: { 'Content-Type': 'application/pdf', ...headers } })

const isPdf = { accept: () => true }
const range = { chunkSize: CHUNK, ...isPdf }
const hdr = (call: unknown[], name: string) => new Headers((call[1] as RequestInit).headers).get(name)

afterEach(() => vi.restoreAllMocks())

describe('normalizeSource with range: the probing request', () => {
  it('sends ONE request with a Range header and the caller\'s fetch options, and keeps the first piece', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(partial(0, CHUNK))
    const fetchOptions = vi.fn(async (u: string) => ({ headers: { Authorization: `Bearer ${u.length}` }, credentials: 'include' as const }))
    const ac = new AbortController()
    const progress = vi.fn()

    const got = await normalizeSource(URL_, { signal: ac.signal, fetchOptions, onProgress: progress, range })

    expect(fetchSpy).toHaveBeenCalledTimes(1)
    const call = fetchSpy.mock.calls[0]!
    expect(call[0]).toBe(URL_)
    expect(hdr(call, 'Range')).toBe(`bytes=0-${CHUNK - 1}`)
    expect(hdr(call, 'Authorization')).toBe(`Bearer ${URL_.length}`)
    expect((call[1] as RequestInit).credentials).toBe('include')
    expect((call[1] as RequestInit).signal).toBe(ac.signal)
    expect(fetchOptions).toHaveBeenCalledWith(URL_)
    expect(got.bytes).toEqual(slice(0, CHUNK))
    expect(got.range?.total).toBe(TOTAL)
    expect(got.filename).toBe('big.pdf')
    expect(got.mime).toBe('application/pdf')
    expect(progress).toHaveBeenLastCalledWith(CHUNK, TOTAL)
  })

  it('replaces a Range header of the caller (it would break the probe)', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(partial(0, CHUNK))
    await normalizeSource(URL_, { fetchOptions: { headers: { range: 'bytes=7-9' } }, range })
    expect(hdr(fetchSpy.mock.calls[0]!, 'Range')).toBe(`bytes=0-${CHUNK - 1}`)
  })

  it('takes filename from Content-Disposition and the type from Content-Type', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      partial(0, CHUNK, { 'Content-Disposition': 'attachment; filename="report.pdf"', 'Content-Type': 'application/pdf; charset=binary' }),
    )
    const got = await normalizeSource('https://x.test/download?id=1', { range })
    expect(got.filename).toBe('report.pdf')
    expect(got.mime).toBe('application/pdf')
  })

  it('a 200 (the server ignores Range) continues with the SAME response: one request, full body, progress', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(whole({ 'Content-Length': String(TOTAL) }))
    const progress = vi.fn()
    const got = await normalizeSource(URL_, { range, onProgress: progress })
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(got.bytes).toEqual(FILE)
    expect(got.range).toBeUndefined()
    expect(progress).toHaveBeenLastCalledWith(TOTAL, TOTAL)
  })

  it('a 206 that already holds the whole file is a normal result (no range handle, no second request)', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(FILE, { status: 206, headers: { 'Content-Range': `bytes 0-${TOTAL - 1}/${TOTAL}` } }),
    )
    const got = await normalizeSource(URL_, { range: { chunkSize: TOTAL + 10, accept: () => true } })
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(got.bytes).toEqual(FILE)
    expect(got.range).toBeUndefined()
  })

  it('reports a failed status like a plain fetch', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('no', { status: 404, statusText: 'Not Found' }))
    await expect(normalizeSource(URL_, { range })).rejects.toThrow(/Failed to fetch document: 404 Not Found/)
  })

  it('rejects with AbortError when the signal aborts', async () => {
    const ac = new AbortController()
    vi.spyOn(globalThis, 'fetch').mockImplementation(
      (_u, init) =>
        new Promise((_r, reject) => {
          init!.signal!.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
        }),
    )
    const p = normalizeSource(URL_, { signal: ac.signal, range })
    ac.abort()
    await expect(p).rejects.toMatchObject({ name: 'AbortError' })
  })

  describe('answers that cannot be trusted are fetched again as a plain request', () => {
    const cases: Array<[string, () => Response]> = [
      ['no Content-Range (hidden from another origin)', () => new Response(slice(0, CHUNK), { status: 206 })],
      ['Content-Range with an unknown total', () => new Response(slice(0, CHUNK), { status: 206, headers: { 'Content-Range': `bytes 0-${CHUNK - 1}/*` } })],
      ['Content-Range that does not start at 0', () => partial(100, 100 + CHUNK)],
      ['Content-Range in another unit', () => new Response(slice(0, CHUNK), { status: 206, headers: { 'Content-Range': `items 0-${CHUNK - 1}/${TOTAL}` } })],
      ['Content-Range that ends past the total', () => new Response(slice(0, CHUNK), { status: 206, headers: { 'Content-Range': `bytes 0-${CHUNK - 1}/${CHUNK - 5}` } })],
      ['a Content-Range far bigger than asked for', () => partial(0, CHUNK * 3)],
      ['a Content-Encoding (a range of encoded content means nothing)', () => partial(0, CHUNK, { 'Content-Encoding': 'gzip' })],
      ['a body shorter than its Content-Range says', () => partial(0, CHUNK, {}, slice(0, CHUNK - 10))],
      ['a body longer than its Content-Range says', () => partial(0, CHUNK, {}, slice(0, CHUNK + 10))],
    ]
    for (const [name, answer] of cases) {
      it(name, async () => {
        const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(answer()).mockResolvedValueOnce(whole())
        const progress = vi.fn()
        const got = await normalizeSource(URL_, { range, onProgress: progress, fetchOptions: { headers: { 'X-A': '1' } } })
        expect(fetchSpy).toHaveBeenCalledTimes(2)
        expect(hdr(fetchSpy.mock.calls[1]!, 'Range')).toBeNull() // the second request is exactly what a plain fetch sends
        expect(hdr(fetchSpy.mock.calls[1]!, 'X-A')).toBe('1')
        expect(got.bytes).toEqual(FILE)
        expect(got.range).toBeUndefined()
      })
    }

    it('416 Range Not Satisfiable (e.g. an empty file)', async () => {
      const fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(new Response(null, { status: 416 }))
        .mockResolvedValueOnce(new Response(new Uint8Array(0), { status: 200 }))
      const got = await normalizeSource(URL_, { range })
      expect(fetchSpy).toHaveBeenCalledTimes(2)
      expect(got.bytes.byteLength).toBe(0)
    })

    it('a document the caller does not want in pieces (not a PDF)', async () => {
      const accept = vi.fn(() => false)
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(partial(0, CHUNK, { 'Content-Type': 'application/octet-stream' })).mockResolvedValueOnce(whole())
      const got = await normalizeSource(URL_, { range: { chunkSize: CHUNK, accept } })
      expect(accept).toHaveBeenCalledWith({ bytes: slice(0, CHUNK), filename: 'big.pdf', mime: undefined })
      expect(fetchSpy).toHaveBeenCalledTimes(2)
      expect(got.bytes).toEqual(FILE)
      expect(got.range).toBeUndefined()
    })
  })

  it('does not probe a data: URL, and ignores `range` for File and bytes', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    const a = await normalizeSource('data:application/pdf;base64,JVBERg==', { range })
    expect(a.bytes.byteLength).toBe(4)
    const b = await normalizeSource(new File([FILE], 'x.pdf'), { range })
    expect(b.bytes).toEqual(FILE)
    const c = await normalizeSource(FILE, { range })
    expect(c.range).toBeUndefined()
    expect(fetchSpy).not.toHaveBeenCalled()
  })
})

describe('RangeSource.fetchRange: every later piece is checked', () => {
  async function open(fetchOptions?: Parameters<typeof normalizeSource>[1] extends infer O ? (O extends { fetchOptions?: infer F } ? F : never) : never, onProgress?: (l: number, t?: number) => void) {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(partial(0, CHUNK, { ETag: '"v1"' }))
    const got = await normalizeSource(URL_, { range, fetchOptions, onProgress })
    fetchSpy.mockReset()
    fetchSpy.mockImplementation(async () => {
      throw new Error('unexpected fetch')
    })
    return { source: got.range!, fetchSpy }
  }

  it('asks for exactly the bytes wanted, with the fetch options (called again for every request) and the given signal', async () => {
    const fetchOptions = vi.fn(async () => ({ headers: { 'X-Token': 'abc' } }))
    const { source, fetchSpy } = await open(fetchOptions)
    fetchSpy.mockResolvedValueOnce(partial(2000, 3000))
    const ac = new AbortController()
    const got = await source.fetchRange(2000, 3000, ac.signal)
    expect(got).toEqual(slice(2000, 3000))
    const call = fetchSpy.mock.calls[0]!
    expect(hdr(call, 'Range')).toBe('bytes=2000-2999')
    expect(hdr(call, 'X-Token')).toBe('abc')
    expect((call[1] as RequestInit).signal).toBe(ac.signal)
    expect(fetchOptions).toHaveBeenCalledTimes(2) // the probe and this request
  })

  it('counts progress as bytes actually arrive (and takes a failed try back)', async () => {
    const progress = vi.fn()
    const { source, fetchSpy } = await open(undefined, progress)
    progress.mockClear()
    fetchSpy.mockResolvedValueOnce(partial(1000, 2000))
    await source.fetchRange(1000, 2000)
    expect(progress).toHaveBeenLastCalledWith(2000, TOTAL)
    fetchSpy.mockResolvedValueOnce(partial(1000, 2000, {}, slice(1000, 1500)))
    await expect(source.fetchRange(1000, 2000)).rejects.toThrow()
    expect(progress).toHaveBeenLastCalledWith(2000, TOTAL)
  })

  const bad: Array<[string, () => Response, RegExp]> = [
    ['a 200 instead of a 206 (the server stopped honouring Range)', () => whole(), /stopped honouring Range/],
    ['a 404', () => new Response('x', { status: 404, statusText: 'Not Found' }), /404 Not Found/],
    ['a 416', () => new Response(null, { status: 416 }), /416/],
    ['a Content-Range for other bytes', () => partial(3000, 4000), /Content-Range "bytes 3000-3999/],
    ['no Content-Range', () => new Response(slice(1000, 2000), { status: 206 }), /Content-Range "null"/],
    ['a Content-Range with another total', () => new Response(slice(1000, 2000), { status: 206, headers: { 'Content-Range': `bytes 1000-1999/${TOTAL + 1}` } }), /size went from 5000 to 5001/],
    ['a Content-Encoding', () => partial(1000, 2000, { 'Content-Encoding': 'br' }), /compressed a byte range/],
    ['another ETag (the file changed)', () => partial(1000, 2000, { ETag: '"v2"' }), /ETag changed/],
    ['a body one byte short', () => partial(1000, 2000, {}, slice(1000, 1999)), /999 bytes where 1000/],
    ['a body one byte long', () => partial(1000, 2000, {}, slice(1000, 2001)), /1001 bytes where 1000|more than the 1000/],
  ]
  for (const [name, answer, message] of bad) {
    it(`rejects ${name}`, async () => {
      const { source, fetchSpy } = await open()
      fetchSpy.mockImplementation(async () => answer())
      await expect(source.fetchRange(1000, 2000)).rejects.toThrow(message)
    })
  }

  it('stops reading a body that is longer than asked for instead of filling memory', async () => {
    const { source, fetchSpy } = await open()
    let pulled = 0
    const body = new ReadableStream<Uint8Array>({
      pull(c) {
        pulled++
        c.enqueue(new Uint8Array(400))
        if (pulled > 100) c.close()
      },
    })
    fetchSpy.mockResolvedValue(new Response(body, { status: 206, headers: { 'Content-Range': 'bytes 1000-1999/5000' } }))
    await expect(source.fetchRange(1000, 2000)).rejects.toThrow(/more than the 1000 bytes/)
    expect(pulled).toBeLessThan(10)
  })

  it('refuses ranges outside the document without asking the server', async () => {
    const { source, fetchSpy } = await open()
    for (const [a, b] of [[-1, 10], [10, 10], [4000, TOTAL + 1], [20, 10]] as const) {
      await expect(source.fetchRange(a, b)).rejects.toThrow(/outside the document/)
    }
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('tries a failed piece once more when the failure may be temporary (network, 5xx), then gives up', async () => {
    const { source, fetchSpy } = await open()
    fetchSpy.mockRejectedValueOnce(new TypeError('network down')).mockResolvedValueOnce(partial(1000, 2000))
    expect(await source.fetchRange(1000, 2000)).toEqual(slice(1000, 2000))
    expect(fetchSpy).toHaveBeenCalledTimes(2)

    fetchSpy.mockReset()
    fetchSpy.mockImplementation(async () => new Response('x', { status: 503, statusText: 'Unavailable' }))
    await expect(source.fetchRange(1000, 2000)).rejects.toThrow(/503/)
    expect(fetchSpy).toHaveBeenCalledTimes(2)
  })

  it('does not retry what a retry cannot fix (a wrong answer, a 404)', async () => {
    const { source, fetchSpy } = await open()
    fetchSpy.mockImplementation(async () => partial(3000, 4000))
    await expect(source.fetchRange(1000, 2000)).rejects.toThrow()
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  it('an aborted signal is an AbortError and is not retried', async () => {
    const { source, fetchSpy } = await open()
    const ac = new AbortController()
    fetchSpy.mockImplementation(
      (_u, init) =>
        new Promise((_r, reject) => {
          init!.signal!.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
        }),
    )
    const p = source.fetchRange(1000, 2000, ac.signal)
    ac.abort()
    await expect(p).rejects.toMatchObject({ name: 'AbortError' })
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })
})
