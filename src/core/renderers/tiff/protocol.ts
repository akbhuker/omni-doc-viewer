/**
 * What the TIFF worker and the page say to each other.
 *
 * Decompressing a big TIFF page (LZW, Deflate, CCITT in JavaScript) takes seconds, and on the page that
 * freezes it. So the directory scan with every safety limit (`scan.ts`) and the pixel decoding run in a
 * Web Worker (`tiff.worker.ts`, which serves a {@link HostApi} through {@link serve}); the page asks for
 * the pages it shows, one at a time, and paints what comes back. When no worker can start, the same host
 * runs on the page (`engine.ts`) and the page cannot tell the difference.
 *
 * The decoded pixels are the one big thing that travels: they are TRANSFERRED (moved, not copied).
 */
import type { PageMeta, Problem } from './scan'

export interface OpenArgs {
  /** The whole file. The worker keeps it (its own copy) for as long as the viewer shows the document. */
  bytes: Uint8Array
}

export interface OpenResult {
  /** The pages to show, in order, sized from their directory entries. */
  pages: PageMeta[]
  /** Reduced-resolution directories that were left out. */
  skipped: number
  /** The directory chain stopped early (truncated or looping). */
  chainBroken: boolean
  /** More pages than the page limit, or the chain hit the directory limit. */
  tooMany: boolean
}

export type DecodeResult =
  /** `rgba` is `width * height * 4` bytes, before the page's orientation is applied. */
  | { ok: true; width: number; height: number; rgba: ArrayBuffer }
  /** The page cannot be shown: `reason` is English (for the warning), `problem` is what the page displays. */
  | { ok: false; reason: string; problem: Problem }

/** The worker's side of the conversation: `open` first, then `decode` for any page, in any order. */
export interface HostApi {
  open(args: OpenArgs): Promise<OpenResult>
  decode(page: number): Promise<DecodeResult>
}

export type HostMethod = keyof HostApi

// --- RPC ---------------------------------------------------------------------------------------------

export interface WireError {
  name: string
  message: string
  code?: string
  format?: string
  details?: unknown
}

export interface Request {
  id: number
  method: HostMethod
  args: unknown[]
}

export type Reply = { id: number; result: unknown } | { id: number; error: WireError }

/** The first thing a worker says: its code (utif2 included) loaded, or it could not. */
export type Hello = { hello: 'ready' } | { hello: 'failed'; message: string }

export interface ScopeLike {
  postMessage(message: unknown, transfer?: Transferable[]): void
  onmessage: ((event: { data: unknown }) => void) | null
}

export function toWireError(e: unknown): WireError {
  const err = e as { name?: unknown; message?: unknown; code?: unknown; format?: unknown; details?: unknown }
  return {
    name: typeof err?.name === 'string' ? err.name : 'Error',
    message: typeof err?.message === 'string' ? err.message : String(e),
    code: typeof err?.code === 'string' ? err.code : undefined,
    format: typeof err?.format === 'string' ? err.format : undefined,
    details: err?.details,
  }
}

/** The transferable buffers of a reply, so they move instead of being copied. */
function transferOf(result: unknown): Transferable[] {
  const decoded = result as Partial<DecodeResult> | undefined
  return decoded && 'rgba' in decoded && decoded.rgba instanceof ArrayBuffer ? [decoded.rgba] : []
}

/** Answer the page's requests with `host`; `ready` settles the hello. Used by the worker entry (and by tests, in-process). */
export function serve(host: HostApi, scope: ScopeLike, ready: Promise<void>): void {
  const say = (hello: Hello): void => scope.postMessage(hello)
  ready.then(
    () => say({ hello: 'ready' }),
    (e) => say({ hello: 'failed', message: e instanceof Error ? e.message : String(e) }),
  )
  scope.onmessage = (event) => {
    const req = event.data as Request
    if (!req || typeof req.id !== 'number') return
    let call: Promise<unknown>
    try {
      call = Promise.resolve((host[req.method] as (...a: unknown[]) => Promise<unknown>)(...req.args))
    } catch (e) {
      call = Promise.reject(e)
    }
    call.then(
      (result) => scope.postMessage({ id: req.id, result } satisfies Reply, transferOf(result)),
      (e) => {
        const error = toWireError(e)
        try {
          scope.postMessage({ id: req.id, error } satisfies Reply)
        } catch {
          scope.postMessage({ id: req.id, error: { ...error, details: undefined } } satisfies Reply) // details that cannot be cloned
        }
      },
    )
  }
}
