import { createHost } from '../../src/core/renderers/xlsx/host'
import { serve, type ScopeLike } from '../../src/core/renderers/xlsx/protocol'

/**
 * A stand-in for `Worker` that runs the spreadsheet host in the same thread (happy-dom has no workers).
 * Messages go through `structuredClone` and arrive in a later task, so the page sees the same
 * conversation as with a real worker: copies, transferred buffers, no shared objects, no sync replies.
 */
export class FakeXlsxWorker {
  static instances: FakeXlsxWorker[] = []
  onmessage: ((e: { data: unknown }) => void) | null = null
  onerror: ((e: unknown) => void) | null = null
  terminated = false
  private readonly scope: ScopeLike

  constructor(readonly url?: unknown, readonly options?: unknown) {
    FakeXlsxWorker.instances.push(this)
    const host = createHost(() => import('@e965/xlsx'))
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

  postMessage(message: unknown): void {
    const copy = structuredClone(message)
    setTimeout(() => {
      if (!this.terminated) this.scope.onmessage?.({ data: copy })
    })
  }

  terminate(): void {
    this.terminated = true
  }
}
