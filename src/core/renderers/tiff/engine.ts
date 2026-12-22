/**
 * Starts the TIFF engine: in a Web Worker when one can run, otherwise on the page.
 *
 * The worker URL is resolved the way modern bundlers expect (`new Worker(new URL(...))`, which Vite,
 * webpack 5, Parcel and Next.js turn into an emitted, hashed worker file). A bundler that does not, a CSP
 * that forbids it, `file://` pages or a wrong `tiff.workerSrc` all show up the same way: the worker
 * never says hello. That is checked here, so the page then falls back to decoding on its own thread
 * (slow for big pages, same result) with a `tiff/worker-fallback` warning.
 */
import { RenderError, type RenderWarning } from '../../types'
import type { DecodeResult, Hello, HostApi, HostMethod, OpenResult, Reply, Request, WireError } from './protocol'

export interface Engine {
  /** `'worker'` while the worker is serving; `'main'` when the page decodes (no worker could start, or it died). */
  readonly mode: 'worker' | 'main'
  /** Scan the file (with every safety limit) and keep it for {@link Engine.decode}. The engine copies what it sends to a worker; `bytes` stays the caller's. */
  open(bytes: Uint8Array): Promise<OpenResult>
  decode(page: number): Promise<DecodeResult>
  /** Stops the engine: the worker is terminated, calls still waiting reject with an `AbortError`. */
  dispose(): void
}

export interface EngineOptions {
  /** `false` decodes everything on the page. */
  worker?: boolean
  /** Worker script URL for bundlers that cannot resolve the bundled one. */
  workerSrc?: string
  signal?: AbortSignal
  warn(warning: Pick<RenderWarning, 'code' | 'message' | 'details'>): void
  /** How long a worker may take to say hello. Default 10 s. */
  helloTimeoutMs?: number
}

export const abortError = (): DOMException => new DOMException('The TIFF worker was stopped.', 'AbortError')

function fromWire(e: WireError): Error {
  if (e.name === 'RenderError' && e.code) return new RenderError(e.message, e.code, e.format as RenderError['format'], e.details)
  const err = new Error(e.message)
  err.name = e.name
  return err
}

/** What a call to the worker rejects with when the worker died (crashed, was killed) after it started. */
const DIED = 'WorkerDied'

/** A started worker: calls go to it until it is disposed or dies. */
interface Link {
  call<K extends HostMethod>(method: K, args: Parameters<HostApi[K]>, transfer?: Transferable[]): ReturnType<HostApi[K]>
  /** Terminates the worker; calls still waiting reject with an `AbortError`. */
  dispose(): void
  /** Set once the worker has died on its own, with why. */
  died?: string
  /** Called once when the worker dies on its own after its hello. */
  onDied?: (reason: string) => void
}

/** The worker, if it starts and says hello; otherwise why not. */
function startWorker(o: EngineOptions): Promise<Link | { reason: string }> {
  return new Promise((resolve) => {
    if (typeof Worker === 'undefined') return resolve({ reason: 'Web Workers are not available here' })
    let worker: Worker
    try {
      // The one place a worker is created. Bundlers need this exact shape, so keep it on one line.
      worker = o.workerSrc ? new Worker(o.workerSrc, { type: 'module' }) : new Worker(new URL('./tiff.worker.js', import.meta.url), { type: 'module' })
    } catch (e) {
      return resolve({ reason: e instanceof Error ? e.message : String(e) })
    }
    const pending = new Map<number, { resolve(v: unknown): void; reject(e: unknown): void }>()
    let nextId = 1
    let live = true
    const stop = (error: Error): void => {
      live = false
      clearTimeout(timer)
      worker.terminate()
      o.signal?.removeEventListener('abort', onAbort)
      for (const p of pending.values()) p.reject(error)
      pending.clear()
    }
    const onAbort = (): void => {
      stop(abortError())
      resolve({ reason: 'aborted' })
    }
    const timer = setTimeout(() => {
      stop(new Error('timeout'))
      resolve({ reason: `the worker did not start within ${(o.helloTimeoutMs ?? 10_000) / 1000} s` })
    }, o.helloTimeoutMs ?? 10_000)
    o.signal?.addEventListener('abort', onAbort, { once: true })

    let helloSeen = false
    worker.onerror = (e) => {
      e.preventDefault?.()
      const reason = e.message || 'the worker script could not be loaded (wrong URL, blocked by the Content Security Policy, or not a module)'
      if (helloSeen) {
        link.died = reason
        stop(Object.assign(new Error(`The TIFF worker crashed: ${reason}`), { name: DIED }))
        link.onDied?.(reason)
        return
      }
      stop(new Error(reason))
      resolve({ reason })
    }
    // A reply that cannot be read back: the call it answers would wait forever, and with it every page behind it in the queue.
    worker.onmessageerror = () => {
      const error = new Error('The TIFF worker sent a reply the page could not read.')
      for (const p of pending.values()) p.reject(error)
      pending.clear()
    }
    worker.onmessage = (event) => {
      const data = event.data as Hello | Reply
      if (!helloSeen) {
        const hello = data as Hello
        if (hello?.hello === 'ready') {
          helloSeen = true
          clearTimeout(timer)
          resolve(link)
        } else if (hello?.hello === 'failed') {
          stop(new Error(hello.message))
          resolve({ reason: hello.message })
        }
        return
      }
      const reply = data as Reply
      const p = pending.get(reply.id)
      if (!p) return
      pending.delete(reply.id)
      if ('error' in reply) p.reject(fromWire(reply.error))
      else p.resolve(reply.result)
    }
    const link: Link = {
      call(method, args, transfer) {
        return new Promise<unknown>((res, rej) => {
          if (!live) return rej(link.died !== undefined ? Object.assign(new Error(`The TIFF worker crashed: ${link.died}`), { name: DIED }) : abortError())
          const id = nextId++
          pending.set(id, { resolve: res, reject: rej })
          try {
            worker.postMessage({ id, method, args } satisfies Request, transfer ?? [])
          } catch (e) {
            pending.delete(id)
            rej(e)
          }
        }) as ReturnType<HostApi[typeof method]>
      },
      dispose() {
        if (live) stop(abortError())
      },
    }
  })
}

/** The engine on the page's own thread. Every call waits for a macrotask first, so a long run of calls never starves the page. */
async function startOnPage(): Promise<Engine> {
  const { createHost, utifOf } = await import('./host')
  const { api } = createHost(async () => utifOf(await import('utif2')))
  let live = true
  const later = <T>(run: () => Promise<T>): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      setTimeout(() => {
        if (!live) return reject(abortError())
        try {
          resolve(run())
        } catch (e) {
          reject(e)
        }
      })
    })
  return {
    mode: 'main',
    open: (bytes) => later(() => api.open({ bytes })),
    decode: (page) => later(() => api.decode(page)),
    dispose() {
      live = false
    },
  }
}

const isDied = (e: unknown): boolean => (e as { name?: unknown } | undefined)?.name === DIED

/** The worker as an {@link Engine}; if it dies after its hello, the page decodes the remaining pages (one warning). */
function engineOver(link: Link, o: EngineOptions): Engine {
  let source: Uint8Array | undefined
  let onPage: Promise<{ page: Engine; opened: OpenResult }> | undefined
  let disposed = false

  const takeOver = (reason: string): Promise<{ page: Engine; opened: OpenResult }> => {
    if (!onPage) {
      o.warn({
        code: 'tiff/worker-fallback',
        message: `The TIFF worker stopped (${reason}); decoding the remaining pages on the main thread, which freezes the page while a big page is decoded. Set tiff.worker: false to silence this.`,
        details: { reason, workerSrc: o.workerSrc },
      })
      onPage = startOnPage().then(async (page) => {
        if (disposed) {
          page.dispose()
          throw abortError()
        }
        // The worker's copy is gone with it; the page still has the file.
        return { page, opened: await page.open(source!) }
      })
    }
    return onPage
  }
  link.onDied = (reason) => {
    if (!disposed) void takeOver(reason).catch(() => undefined)
  }

  const engine: Engine = {
    get mode() {
      return onPage ? 'main' : 'worker'
    },
    async open(bytes) {
      source = bytes
      if (!onPage) {
        // A copy for the worker (`new Uint8Array(view)` copies even when `bytes` is a Node Buffer, whose `slice` is only a view), moved, not cloned.
        const copy = new Uint8Array(bytes)
        try {
          return await link.call('open', [{ bytes: copy }], [copy.buffer])
        } catch (e) {
          if (!isDied(e)) throw e
        }
      }
      return (await takeOver(link.died ?? 'it stopped')).opened
    },
    async decode(i) {
      if (!onPage) {
        try {
          return await link.call('decode', [i])
        } catch (e) {
          if (!isDied(e)) throw e
        }
      }
      return (await takeOver(link.died ?? 'it stopped')).page.decode(i)
    },
    dispose() {
      disposed = true
      link.dispose()
      void onPage?.then(({ page }) => page.dispose(), () => undefined)
    },
  }
  return engine
}

export async function createEngine(o: EngineOptions): Promise<Engine> {
  if (o.worker !== false) {
    const started = await startWorker(o)
    if ('call' in started) return engineOver(started, o)
    if (o.signal?.aborted) throw abortError()
    o.warn({
      code: 'tiff/worker-fallback',
      message: `The TIFF worker could not be started (${started.reason}); decoding pages on the main thread, which freezes the page while a big page is decoded. Set tiff.workerSrc or let your bundler emit the worker (see README → The TIFF worker), or set tiff.worker: false to silence this.`,
      details: { reason: started.reason, workerSrc: o.workerSrc },
    })
  }
  return startOnPage()
}
