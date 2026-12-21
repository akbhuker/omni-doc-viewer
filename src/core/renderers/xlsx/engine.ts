/**
 * Starts the spreadsheet engine: in a Web Worker when one can run, otherwise on the page.
 *
 * The worker URL is resolved the way modern bundlers expect (`new Worker(new URL(...))`, which Vite,
 * webpack 5, Parcel and Next.js turn into an emitted, hashed worker file). A bundler that does not, a CSP
 * that forbids it, `file://` pages or a wrong `xlsx.workerSrc` all show up the same way: the worker
 * never says hello. That is checked here, so the page then falls back to parsing on its own thread
 * (slow for big workbooks, same result) with an `xlsx/worker-fallback` warning.
 */
import { RenderError, type RenderWarning } from '../../types'
import type { Hello, HostApi, HostMethod, Reply, Request, WireError } from './protocol'

export interface Engine {
  readonly mode: 'worker' | 'main'
  call<K extends HostMethod>(method: K, ...args: Parameters<HostApi[K]>): ReturnType<HostApi[K]>
  /** Stops the engine: the worker is terminated, calls still waiting reject with an `AbortError`. */
  dispose(): void
}

export interface EngineOptions {
  /** `false` runs everything on the page. */
  worker?: boolean
  /** Worker script URL for bundlers that cannot resolve the bundled one. */
  workerSrc?: string
  signal?: AbortSignal
  warn(warning: Pick<RenderWarning, 'code' | 'message' | 'details'>): void
  /** How long a worker may take to say hello. Default 10 s. */
  helloTimeoutMs?: number
}

const abortError = (): DOMException => new DOMException('The spreadsheet worker was stopped.', 'AbortError')

function fromWire(e: WireError): Error {
  if (e.name === 'RenderError' && e.code) {
    // `details.cause` came through structured clone as an Error (or a plain object); make it an Error again.
    const d = e.details as { cause?: unknown } | undefined
    const cause = d?.cause as { message?: unknown } | undefined
    const details = cause && !(cause instanceof Error) ? { ...d, cause: new Error(String(cause.message ?? '')) } : e.details
    return new RenderError(e.message, e.code, e.format as RenderError['format'], details)
  }
  const err = new Error(e.message)
  err.name = e.name
  return err
}

/** The worker, if it starts and says hello; otherwise why not. */
function startWorker(o: EngineOptions): Promise<Engine | { reason: string }> {
  return new Promise((resolve) => {
    if (typeof Worker === 'undefined') return resolve({ reason: 'Web Workers are not available here' })
    let worker: Worker
    try {
      // The one place a worker is created. Bundlers need this exact shape, so keep it on one line.
      worker = o.workerSrc ? new Worker(o.workerSrc, { type: 'module' }) : new Worker(new URL('./xlsx.worker.js', import.meta.url), { type: 'module' })
    } catch (e) {
      return resolve({ reason: e instanceof Error ? e.message : String(e) })
    }
    const pending = new Map<number, { resolve(v: unknown): void; reject(e: unknown): void }>()
    let nextId = 1
    let live = true
    const stop = (error: Error): void => {
      live = false
      worker.terminate()
      o.signal?.removeEventListener('abort', onAbort)
      for (const p of pending.values()) p.reject(error)
      pending.clear()
    }
    const onAbort = (): void => {
      stop(abortError())
      resolve({ reason: 'aborted' })
    }
    o.signal?.addEventListener('abort', onAbort, { once: true })
    const timer = setTimeout(() => {
      stop(new Error('timeout'))
      resolve({ reason: `the worker did not start within ${(o.helloTimeoutMs ?? 10_000) / 1000} s` })
    }, o.helloTimeoutMs ?? 10_000)

    let helloSeen = false
    worker.onerror = (e) => {
      e.preventDefault?.()
      const reason = e.message || 'the worker script could not be loaded (wrong URL, blocked by the Content Security Policy, or not a module)'
      if (helloSeen) return stop(new Error(`The spreadsheet worker crashed: ${reason}`))
      clearTimeout(timer)
      stop(new Error(reason))
      resolve({ reason })
    }
    worker.onmessage = (event) => {
      const data = event.data as Hello | Reply
      if (!helloSeen) {
        const hello = data as Hello
        if (hello?.hello === 'ready') {
          helloSeen = true
          clearTimeout(timer)
          resolve(engine)
        } else if (hello?.hello === 'failed') {
          clearTimeout(timer)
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
    const engine: Engine = {
      mode: 'worker',
      call(method, ...args) {
        return new Promise<unknown>((res, rej) => {
          if (!live) return rej(abortError())
          const id = nextId++
          pending.set(id, { resolve: res, reject: rej })
          try {
            worker.postMessage({ id, method, args } satisfies Request)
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
  const { createHost } = await import('./host')
  const { api } = createHost(() => import('@e965/xlsx'))
  let live = true
  return {
    mode: 'main',
    call(method, ...args) {
      return new Promise<unknown>((resolve, reject) => {
        setTimeout(() => {
          if (!live) return reject(abortError())
          try {
            resolve((api[method] as (...a: unknown[]) => Promise<unknown>)(...args))
          } catch (e) {
            reject(e)
          }
        })
      }) as ReturnType<HostApi[typeof method]>
    },
    dispose() {
      live = false
    },
  }
}

export async function createEngine(o: EngineOptions): Promise<Engine> {
  if (o.worker !== false) {
    const started = await startWorker(o)
    if ('call' in started) return started
    if (o.signal?.aborted) throw abortError()
    o.warn({
      code: 'xlsx/worker-fallback',
      message: `The spreadsheet worker could not be started (${started.reason}); reading the workbook on the main thread, which freezes the page while a big workbook opens. Set xlsx.workerSrc or let your bundler emit the worker (see README → The spreadsheet worker), or set xlsx.worker: false to silence this.`,
      details: { reason: started.reason, workerSrc: o.workerSrc },
    })
  }
  return startOnPage()
}
