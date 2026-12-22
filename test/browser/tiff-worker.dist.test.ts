/**
 * The BUILT package (`pnpm build` first; skipped when `dist/` is missing): a bundler, here Vite's dev
 * server, must be able to find the TIFF worker from the library's own file, and the minified worker
 * must run from a plain URL.
 */
import { describe, it, expect, afterEach, vi } from 'vitest'
import { makeTiff } from '../helpers/tiff-fixtures'

const entry = import.meta.glob('../../dist/index.js')
const standalone = import.meta.glob('../../dist/tiff.worker.standalone.js', { query: '?url', import: 'default', eager: true }) as unknown as Record<string, string>

const NativeWorker = Worker
const created: Array<{ url: string }> = []
afterEach(() => {
  globalThis.Worker = NativeWorker
  created.length = 0
})
function spy(): void {
  globalThis.Worker = class extends NativeWorker {
    constructor(url: string | URL, options?: WorkerOptions) {
      super(url, options)
      created.push({ url: String(url) })
    }
  } as typeof Worker
}

const bytes = () => makeTiff([{ width: 30, height: 20, fill: [10, 200, 30] }, { width: 30, height: 20, fill: [90, 20, 30] }])

async function render(options: { tiff?: { workerSrc?: string } } = {}) {
  const lib = (await entry['../../dist/index.js']!()) as typeof import('../../src/core')
  const scroller = document.createElement('div')
  scroller.style.cssText = 'width:600px;height:3000px;overflow-y:auto'
  const container = document.createElement('div')
  scroller.appendChild(container)
  document.body.appendChild(scroller)
  const warnings: string[] = []
  const result = await lib.renderDocument({ container, source: bytes(), type: 'tiff', ...options, onWarning: (w) => warnings.push(w.code) })
  return { container, scroller, result, warnings }
}

describe.skipIf(Object.keys(entry).length === 0)('built dist', () => {
  it('resolves tiff.worker.js next to the library, starts it and decodes the pages in it', async () => {
    spy()
    const { container, scroller, result, warnings } = await render()
    expect(created).toHaveLength(1)
    expect(created[0]!.url).toContain('tiff.worker')
    await vi.waitFor(() => expect(container.querySelectorAll('canvas')).toHaveLength(2))
    expect(warnings).not.toContain('tiff/worker-fallback')
    expect(Array.from(container.querySelector('canvas')!.getContext('2d')!.getImageData(5, 5, 1, 1).data)).toEqual([10, 200, 30, 255])
    result.destroy()
    scroller.remove()
  })

  it.skipIf(Object.keys(standalone).length === 0)('runs the minified worker from an explicit URL (tiff.workerSrc)', async () => {
    spy()
    const src = Object.values(standalone)[0]!
    const { container, scroller, result, warnings } = await render({ tiff: { workerSrc: src } })
    expect(created[0]!.url).toBe(src)
    await vi.waitFor(() => expect(container.querySelectorAll('canvas')).toHaveLength(2))
    expect(warnings).not.toContain('tiff/worker-fallback')
    result.destroy()
    scroller.remove()
  })
})
