/**
 * Reading a document from its URL in pieces (HTTP `Range`), so a big PDF can open after its first few hundred
 * kilobytes instead of after the whole file. This file holds the parts that know about HTTP; `source.ts` decides
 * when to use them and `renderers/pdf/range.ts` hands the pieces to pdf.js.
 *
 * Nothing here trusts the server: every piece must come back as a 206 whose `Content-Range` names exactly the bytes
 * asked for and the size already known, with exactly that many bytes in the body. Anything else is an error, never
 * a silently wrong file.
 */
import type { FetchOptions, PdfTuning, ProgressCallback, RangeSource } from './types'

export const DEFAULT_RANGE_CHUNK = 256 * 1024
const MIN_RANGE_CHUNK = 16 * 1024
const MAX_RANGE_CHUNK = 16 * 1024 * 1024
const RETRY_DELAY_MS = 400

export interface RangeLoadingConfig {
  chunkSize: number
  autoFetch: boolean
}

/** `pdf.rangeLoading` as a config, or undefined when range loading is switched off. */
export function resolveRangeLoading(tuning: PdfTuning | undefined): RangeLoadingConfig | undefined {
  const opt = tuning?.rangeLoading
  if (opt === false) return undefined
  const o = typeof opt === 'object' && opt !== null ? opt : {}
  const size = Number.isFinite(o.chunkSize) ? Math.floor(o.chunkSize!) : DEFAULT_RANGE_CHUNK
  return {
    chunkSize: Math.min(MAX_RANGE_CHUNK, Math.max(MIN_RANGE_CHUNK, size)),
    autoFetch: o.autoFetch === true,
  }
}

export interface ContentRange {
  start: number
  /** Inclusive, as in the header. */
  end: number
  /** `undefined` when the server answers `*` (size unknown). */
  total: number | undefined
}

/** Parse `Content-Range: bytes 0-1023/4096`. Anything else (another unit, a reversed range) is `undefined`. */
export function parseContentRange(header: string | null): ContentRange | undefined {
  if (!header) return undefined
  const m = /^\s*bytes\s+(\d+)-(\d+)\/(\d+|\*)\s*$/i.exec(header)
  if (!m) return undefined
  const start = Number(m[1])
  const end = Number(m[2])
  const total = m[3] === '*' ? undefined : Number(m[3])
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end < start) return undefined
  if (total !== undefined && (!Number.isSafeInteger(total) || end >= total)) return undefined
  return { start, end, total }
}

/** A byte range that failed. `retryable` marks failures that may pass on a second try (network, 5xx). */
export class RangeFetchError extends Error {
  constructor(
    message: string,
    public readonly retryable = false,
    public readonly cause?: unknown,
  ) {
    super(message)
    this.name = 'RangeFetchError'
  }
}

const abortError = () => new DOMException('Aborted', 'AbortError')

export function hasContentEncoding(res: Response): boolean {
  const enc = res.headers.get('content-encoding')
  return !!enc && enc.trim().toLowerCase() !== 'identity'
}

/** `fetch(url)` with the caller's `fetchOptions`, our `signal`, and (optionally) a `Range` header on top. */
export async function fetchUrl(
  url: string,
  fetchOptions: FetchOptions | undefined,
  signal: AbortSignal | undefined,
  range?: string,
): Promise<Response> {
  const init = typeof fetchOptions === 'function' ? await fetchOptions(url) : fetchOptions
  if (!range) return fetch(url, { ...init, signal })
  const headers = new Headers(init?.headers)
  headers.set('Range', range)
  // Our signal always wins so cancellation stays under the library's control.
  return fetch(url, { ...init, headers, signal })
}

/** Drop a response we will not read, so the connection is not kept busy with a body nobody wants. */
export async function discard(res: Response): Promise<void> {
  try {
    await res.body?.cancel()
  } catch {
    /* already closed */
  }
}

/**
 * Read a body that must be exactly `expected` bytes. Stops at once when it is longer (a server that ignores the
 * range and sends the whole file must not fill memory) and rejects when it is shorter.
 */
export async function readExactly(
  res: Response,
  expected: number,
  signal: AbortSignal | undefined,
  onBytes?: (n: number) => void,
): Promise<Uint8Array> {
  const declared = res.headers.get('content-length')
  if (declared !== null && !hasContentEncoding(res) && Number(declared) !== expected) {
    await discard(res)
    throw new RangeFetchError(`The server sent ${declared} bytes where ${expected} were asked for.`)
  }
  if (!res.body || typeof res.body.getReader !== 'function') {
    const bytes = new Uint8Array(await res.arrayBuffer())
    if (bytes.byteLength !== expected) {
      throw new RangeFetchError(`The server sent ${bytes.byteLength} bytes where ${expected} were asked for.`)
    }
    onBytes?.(bytes.byteLength)
    return bytes
  }
  const out = new Uint8Array(expected)
  let n = 0
  const reader = res.body.getReader()
  for (;;) {
    if (signal?.aborted) {
      await reader.cancel().catch(() => {})
      throw abortError()
    }
    const { done, value } = await reader.read()
    if (done) break
    if (n + value.byteLength > expected) {
      await reader.cancel().catch(() => {})
      throw new RangeFetchError(`The server sent more than the ${expected} bytes asked for.`)
    }
    out.set(value, n)
    n += value.byteLength
    onBytes?.(value.byteLength)
  }
  if (n !== expected) {
    throw new RangeFetchError(`The server sent ${n} bytes where ${expected} were asked for (the body ended early).`, true)
  }
  return out
}

function wait(ms: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortError())
    const done = () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    }
    const onAbort = () => {
      done()
      reject(abortError())
    }
    const timer = setTimeout(() => {
      done()
      resolve()
    }, ms)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

export interface RangeSourceInit {
  url: string
  total: number
  /** What the first response said about the file; later pieces must agree. */
  etag: string | null
  /** Bytes already fetched (the first piece). */
  fetched: number
  fetchOptions?: FetchOptions
  onProgress?: ProgressCallback
}

/** A {@link RangeSource} that fetches pieces of `url` with the same `fetchOptions` as the first request. */
export function createRangeSource(init: RangeSourceInit): RangeSource {
  const { url, total, etag, fetchOptions, onProgress } = init
  let fetched = init.fetched
  const report = (delta: number): void => {
    fetched = Math.max(0, fetched + delta)
    onProgress?.(Math.min(fetched, total), total)
  }

  async function attempt(begin: number, end: number, signal: AbortSignal | undefined, counted: { n: number }) {
    const expected = end - begin
    const where = `${begin}-${end - 1}`
    let res: Response
    try {
      res = await fetchUrl(url, fetchOptions, signal, `bytes=${where}`)
    } catch (err) {
      if (signal?.aborted) throw abortError()
      throw new RangeFetchError(`Could not fetch bytes ${where} of the document (${url}): ${String(err)}`, true, err)
    }
    const fail = async (message: string, retryable = false): Promise<never> => {
      await discard(res)
      throw new RangeFetchError(message, retryable)
    }
    if (res.status !== 206) {
      return fail(
        res.status === 200
          ? `The server stopped honouring Range requests (bytes ${where} came back as a full 200 response) (${url}).`
          : `Failed to fetch document range ${where}: ${res.status} ${res.statusText} (${url})`,
        res.status >= 500 || res.status === 429 || res.status === 408,
      )
    }
    const cr = parseContentRange(res.headers.get('content-range'))
    if (!cr || cr.start !== begin || cr.end !== end - 1) {
      return fail(`The server answered bytes ${where} with Content-Range "${res.headers.get('content-range')}" (${url}).`)
    }
    if (cr.total !== undefined && cr.total !== total) {
      return fail(`The document changed while it was being read: its size went from ${total} to ${cr.total} bytes (${url}).`)
    }
    if (hasContentEncoding(res)) return fail(`The server compressed a byte range (${url}); ranges of encoded content cannot be used.`)
    const now = res.headers.get('etag')
    if (etag && now && etag !== now) return fail(`The document changed while it was being read (its ETag changed) (${url}).`)
    return readExactly(res, expected, signal, (n) => {
      counted.n += n
      report(n)
    })
  }

  return {
    total,
    async fetchRange(begin, end, signal) {
      if (!Number.isSafeInteger(begin) || !Number.isSafeInteger(end) || begin < 0 || end <= begin || end > total) {
        throw new RangeFetchError(`Bytes ${begin}-${end - 1} are outside the document (${total} bytes).`)
      }
      for (let tries = 1; ; tries++) {
        const counted = { n: 0 }
        try {
          return await attempt(begin, end, signal, counted)
        } catch (err) {
          report(-counted.n) // a failed try is not progress
          if (signal?.aborted) throw abortError()
          if (!(err instanceof RangeFetchError && err.retryable) || tries >= 2) throw err
          await wait(RETRY_DELAY_MS, signal)
        }
      }
    },
  }
}
