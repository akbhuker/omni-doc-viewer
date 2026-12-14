/**
 * The BUILT package (`pnpm build` first; skipped when `dist/` is missing): a bundler, here Vite's dev
 * server, must be able to find the worker from the library's own file, and the self-contained
 * worker must run from a plain URL.
 */
import { describe, it, expect, afterEach } from 'vitest'
import { makeWorkbook } from '../helpers/xlsx-fixtures'

const entry = import.meta.glob('../../dist/index.js')
const standalone = import.meta.glob('../../dist/xlsx.worker.standalone.js', { query: '?url', import: 'default', eager: true }) as unknown as Record<string, string>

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

const bytes = () => makeWorkbook([{ name: 'S', rows: [['apple', 1], ['pear', 2]] }])

async function render(options: { xlsx?: { workerSrc?: string } } = {}) {
  const lib = (await entry['../../dist/index.js']!()) as typeof import('../../src/core')
  const container = document.createElement('div')
  container.style.cssText = 'width:600px;height:300px'
  document.body.appendChild(container)
  const warnings: string[] = []
  const result = await lib.renderDocument({ container, source: bytes(), type: 'xlsx', ...options, onWarning: (w) => warnings.push(w.code) })
  return { container, result, warnings }
}

describe.skipIf(Object.keys(entry).length === 0)('built dist', () => {
  it('resolves xlsx.worker.js next to the library, starts it and reads the workbook in it', async () => {
    spy()
    const { container, result, warnings } = await render()
    expect(created).toHaveLength(1)
    expect(created[0]!.url).toContain('xlsx.worker')
    expect(warnings).not.toContain('xlsx/worker-fallback')
    expect(container.querySelector('tbody')?.textContent).toBe('apple1pear2')
    result.destroy()
    container.remove()
  })

  it.skipIf(Object.keys(standalone).length === 0)('runs the self-contained worker from an explicit URL (xlsx.workerSrc)', async () => {
    spy()
    const src = Object.values(standalone)[0]!
    const { container, result, warnings } = await render({ xlsx: { workerSrc: src } })
    expect(created[0]!.url).toBe(src)
    expect(warnings).not.toContain('xlsx/worker-fallback')
    expect(container.querySelector('tbody')?.textContent).toBe('apple1pear2')
    expect((await result.search!.search('pear')).total).toBe(1)
    result.destroy()
    container.remove()
  })
})
