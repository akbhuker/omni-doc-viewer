import { createHost, utifOf } from '../../src/core/renderers/tiff/host'
import { serve, type ScopeLike } from '../../src/core/renderers/tiff/protocol'

/**
 * A stand-in for `Worker` that runs the TIFF host in the same thread (happy-dom has no workers).
 * Messages go through `structuredClone` (transferred buffers move) and arrive in a later task, so the page sees
 * the same conversation as with a real worker: copies, detached buffers, no shared objects, no sync replies.
 */
export class FakeTiffWorker {
  static instances: FakeTiffWorker[] = []
  onmessage: ((e: { data: unknown }) => void) | null = null
  onerror: ((e: unknown) => void) | null = null
  terminated = false
  /** Messages the page sent, for assertions. */
  readonly received: Array<{ method: string; args: unknown[] }> = []
  private readonly scope: ScopeLike

  constructor(readonly url?: unknown, readonly options?: unknown) {
    FakeTiffWorker.instances.push(this)
    const host = createHost(async () => utifOf(await import('utif2')))
    this.scope = {
      onmessage: null,
      postMessage: (message, transfer) => {
        const copy = structuredClone(message, { transfer: transfer ?? [] })
        setTimeout(() => {
          if (!this.terminated) this.onmessage?.({ data: copy })
        })
      },
    }
    serve(host.api, this.scope, host.preload())
  }

  postMessage(message: unknown, transfer: Transferable[] = []): void {
    const copy = structuredClone(message, { transfer })
    const req = copy as { method: string; args: unknown[] }
    this.received.push({ method: req.method, args: req.args })
    setTimeout(() => {
      if (!this.terminated) this.scope.onmessage?.({ data: copy })
    })
  }

  terminate(): void {
    this.terminated = true
  }
}
