/**
 * Feeds pdf.js a PDF that is fetched in pieces. pdf.js asks its `PDFDataRangeTransport` for byte ranges
 * (`requestDataRange`); ours fetches them from the URL (through {@link RangeSource}, which checks every answer) and
 * hands them back (`onDataRange`). A few fetches run at once, the rest wait their turn.
 *
 * pdf.js has no way to be told "that range failed", so a failure is reported through `onError` and the owner ends
 * the load: an error from `render()` while the document is opening, a warning and a closed document afterwards.
 * Nothing is left waiting for data that will never arrive.
 */
import type { RangeSource } from '../../types'

/** Fetches in flight at once; browsers allow about six connections per host anyway. */
const MAX_CONCURRENT = 6

export interface RangeTransportOptions {
  /** The viewer's abort signal; aborting it cancels every fetch. */
  signal?: AbortSignal
  /** A range could not be fetched (not called after `abort()` or `signal`). */
  onError(error: Error): void
}

export interface RangeTransport {
  /** Pass as `getDocument({ range })`. */
  transport: any
  /** Cancel every fetch in flight and ignore further requests. Safe to call twice. */
  abort(): void
}

/**
 * `pdfjs` is the module (the class to extend only exists once it is loaded). `first` is the start of the file, which
 * pdf.js takes over; it must not be used afterwards.
 */
export function createRangeTransport(
  pdfjs: any,
  source: RangeSource,
  first: Uint8Array,
  options: RangeTransportOptions,
): RangeTransport {
  const controller = new AbortController()
  let stopped = false
  let active = 0
  const queue: Array<{ begin: number; end: number }> = []

  function stop(): void {
    if (stopped) return
    stopped = true
    queue.length = 0
    controller.abort()
  }
  if (options.signal) {
    if (options.signal.aborted) stop()
    else options.signal.addEventListener('abort', stop, { once: true })
  }

  const fail = (err: unknown): void => {
    if (stopped) return
    const error = err instanceof Error ? err : new Error(String(err))
    stop()
    options.onError(error)
  }

  class RangeTransportImpl extends pdfjs.PDFDataRangeTransport {
    constructor() {
      super(source.total, first, false, null)
    }

    requestDataRange(begin: number, end: number): void {
      if (stopped) return
      queue.push({ begin, end })
      pump(this)
    }

    abort(): void {
      stop()
    }
  }

  function pump(transport: InstanceType<typeof RangeTransportImpl>): void {
    while (!stopped && active < MAX_CONCURRENT && queue.length > 0) {
      const { begin, end } = queue.shift()!
      active++
      source.fetchRange(begin, end, controller.signal).then(
        (chunk) => {
          active--
          if (!stopped) {
            try {
              transport.onDataRange(begin, chunk)
            } catch {
              /* pdf.js dropped the request (the document is closing) */
            }
          }
          pump(transport)
        },
        (err) => {
          active--
          fail(err)
        },
      )
    }
  }

  return { transport: new RangeTransportImpl(), abort: stop }
}
