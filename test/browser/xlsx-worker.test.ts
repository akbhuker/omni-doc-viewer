/**
 * The spreadsheet worker in a real browser: the page stays responsive while a big workbook opens,
 * the worker is stopped with the viewer, a worker that cannot start falls back to the page's own thread,
 * and both ways give the same result.
 */
import { describe, it, expect, afterEach, vi } from 'vitest'
import { createViewer, renderDocument } from '../../src/core'
import type { RenderResult, RenderWarning } from '../../src/core'
import { makeWorkbook, patchXlsx } from '../helpers/xlsx-fixtures'
import { makeBigWorkbook } from '../helpers/xlsx-big'

const NativeWorker = Worker
let created: Worker[] = []
let terminated: Worker[] = []
let boxes: HTMLElement[] = []
let results: RenderResult[] = []

/** Records every Worker the library starts and every one it terminates. */
function spyOnWorkers(): void {
  created = []
  terminated = []
  globalThis.Worker = class extends NativeWorker {
    constructor(url: string | URL, options?: WorkerOptions) {
      super(url, options)
      created.push(this)
      const terminate = this.terminate.bind(this)
      this.terminate = () => {
        terminated.push(this)
        terminate()
      }
    }
  } as typeof Worker
}

afterEach(() => {
  for (const r of results) r.destroy()
  for (const b of boxes) b.remove()
  results = []
  boxes = []
  globalThis.Worker = NativeWorker
  vi.restoreAllMocks()
})

function mount(height = 400): HTMLDivElement {
  const box = document.createElement('div')
  box.style.cssText = `width:700px;height:${height}px;position:relative`
  document.body.appendChild(box)
  boxes.push(box)
  return box
}

async function open(source: Uint8Array, xlsx: { worker?: boolean; workerSrc?: string } = {}) {
  const warnings: RenderWarning[] = []
  const container = mount()
  const result = await renderDocument({ container, source, type: 'xlsx', xlsx, onWarning: (w) => warnings.push(w) })
  results.push(result)
  return { container, result, warnings }
}

const small = () => makeWorkbook([{ name: 'One', rows: [['apple', 1], ['pear', 2]] }])

describe('responsiveness while a big workbook opens', () => {
  // 60 000 x 20 cells: about 7.5 MB of .xlsx that SheetJS needs seconds to read.
  let big: Uint8Array
  const measure = async (xlsx: { worker: boolean }) => {
    big ??= await makeBigWorkbook({ rows: 60_000, cols: 20 })
    await open(small(), xlsx) // load the renderer's code (and start the worker script once) outside the measurement
    await new Promise((r) => setTimeout(r, 1500)) // let the garbage of building the file go first
    // Long-task entries exist in Chromium only (Firefox and WebKit do not implement them), so the frame probe below is
    // what every engine is held to; the long-task numbers are an extra check where the engine reports them.
    const longTasks: number[] = []
    const hasLongTasks = PerformanceObserver.supportedEntryTypes?.includes('longtask') ?? false
    const observer = new PerformanceObserver((list) => list.getEntries().forEach((e) => longTasks.push(e.duration)))
    if (hasLongTasks) observer.observe({ entryTypes: ['longtask'] })
    // A frame probe: how long the page went without painting.
    let last = performance.now()
    let worstGap = 0
    let probing = true
    const tick = (): void => {
      const now = performance.now()
      worstGap = Math.max(worstGap, now - last)
      last = now
      if (probing) requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
    const t0 = performance.now()
    const { container, result } = await open(big, xlsx)
    const opened = performance.now() - t0
    await new Promise((r) => setTimeout(r, 300))
    probing = false
    observer.disconnect()
    const worst = Math.max(0, ...longTasks)
    console.log(`[perf] 60k x 20 workbook, worker: ${xlsx.worker}: opened in ${opened.toFixed(0)} ms, longest task ${hasLongTasks ? worst.toFixed(0) : 'n/a'} ms, longest frame gap ${worstGap.toFixed(0)} ms`)
    return { container, result, opened, worst, worstGap, hasLongTasks }
  }

  it('in a worker: the page never stalls (on an idle machine no task passes 50 ms; the bound here leaves room for other test files sharing the browser)', async () => {
    const { container, worst, worstGap, hasLongTasks } = await measure({ worker: true })
    expect(container.querySelector('tbody tr[data-row="0"]')?.textContent).toContain('Item')
    // Reading on the page blocks it for the whole parse (seconds, see the control below).
    if (hasLongTasks) expect(worst).toBeLessThan(250)
    expect(worstGap).toBeLessThan(400)
  }, 120_000)

  it('without one (control): the page is blocked for the whole read, so the probe really sees it', async () => {
    const { worst, worstGap, hasLongTasks } = await measure({ worker: false })
    expect(worstGap).toBeGreaterThan(1000)
    if (hasLongTasks) expect(worst).toBeGreaterThan(1000)
  }, 120_000)

  it('keeps scrolling smooth: far rows show up while the rest streams in', async () => {
    big ??= await makeBigWorkbook({ rows: 60_000, cols: 20 })
    const { container, result } = await open(big)
    const scroller = container.querySelector<HTMLElement>('.odv-table')!
    scroller.scrollTop = 28 * 45_000
    scroller.dispatchEvent(new Event('scroll'))
    await vi.waitFor(() => expect(container.querySelector('tbody tr[data-row="45010"]')?.textContent).toContain('Item'), { timeout: 20_000 })
    await result.preparePrint!()
    expect(result.getPrintHtml!()).toContain('Item')
  }, 120_000)
})

describe('worker lifecycle', () => {
  it('starts a module worker and terminates it when the viewer result is destroyed', async () => {
    spyOnWorkers()
    const { result, warnings } = await open(small())
    expect(created).toHaveLength(1)
    expect(terminated).toHaveLength(0)
    expect(warnings.filter((w) => w.code === 'xlsx/worker-fallback')).toHaveLength(0)
    result.destroy()
    expect(terminated).toEqual(created)
  })

  it('terminates the worker when another document replaces the workbook in a viewer', async () => {
    spyOnWorkers()
    const host = mount(500)
    const viewer = createViewer({ host })
    await viewer.load(small(), { type: 'xlsx' })
    expect(created).toHaveLength(1)
    expect(terminated).toHaveLength(0)
    await viewer.load(new TextEncoder().encode('# hello'), { type: 'markdown' })
    expect(terminated).toEqual(created)
    viewer.destroy()
  })

  it('terminates the worker when the render is aborted while the workbook is still being read', async () => {
    spyOnWorkers()
    const big = await makeBigWorkbook({ rows: 20_000, cols: 20 })
    const ac = new AbortController()
    const pending = renderDocument({ container: mount(), source: big, type: 'xlsx', signal: ac.signal })
    await vi.waitFor(() => expect(created).toHaveLength(1))
    await new Promise((r) => setTimeout(r, 300)) // the worker is parsing by now
    ac.abort()
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    expect(terminated).toEqual(created)
  }, 60_000)

  it('terminates the worker when the file is refused', async () => {
    spyOnWorkers()
    const bad = new Uint8Array([0x50, 0x4b, 3, 4, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24])
    await expect(renderDocument({ container: mount(), source: bad, type: 'xlsx' })).rejects.toBeTruthy()
    expect(created.length).toBeGreaterThan(0)
    expect(terminated).toEqual(created)
  })

  it('reports a refused archive as the same RenderError code the page-side guard uses', async () => {
    const withLimit = { limits: { maxUncompressedBytes: 100 } }
    const err = await renderDocument({ container: mount(), source: small(), type: 'xlsx', ...withLimit }).catch((e: unknown) => e)
    expect(err).toMatchObject({ name: 'RenderError', code: 'ARCHIVE_TOO_LARGE', format: 'xlsx' })
  })
})

describe('when no worker can run', () => {
  const FALLBACK = 'xlsx/worker-fallback'

  it('falls back to the page when the worker URL is not a script, with a warning', async () => {
    spyOnWorkers()
    const { container, warnings, result } = await open(small(), { workerSrc: '/definitely/not/there.js' })
    expect(warnings.map((w) => w.code)).toContain(FALLBACK)
    expect(warnings.find((w) => w.code === FALLBACK)!.details).toMatchObject({ workerSrc: '/definitely/not/there.js' })
    expect(container.querySelector('tbody')?.textContent).toBe('apple1pear2')
    expect(terminated).toEqual(created) // the failed worker was cleaned up
    expect((await result.search!.search('pear')).total).toBe(1) // everything still works on the page
    expect(await result.getText!()).toContain('apple\t1')
  })

  it('falls back when the browser refuses to create the worker (CSP, file://)', async () => {
    globalThis.Worker = class {
      constructor() {
        throw new DOMException('Refused to create a worker', 'SecurityError')
      }
    } as unknown as typeof Worker
    const { container, warnings } = await open(small())
    expect(warnings.find((w) => w.code === FALLBACK)?.message).toMatch(/Refused to create a worker/)
    expect(container.querySelector('tbody')?.textContent).toBe('apple1pear2')
  })

  it('falls back when there is no Worker at all', async () => {
    ;(globalThis as { Worker?: unknown }).Worker = undefined
    const { container, warnings } = await open(small())
    expect(warnings.map((w) => w.code)).toContain(FALLBACK)
    expect(container.querySelector('tbody')?.textContent).toBe('apple1pear2')
  })

  it('xlsx.worker: false reads on the page without starting a worker or warning', async () => {
    spyOnWorkers()
    const { container, warnings } = await open(small(), { worker: false })
    expect(created).toHaveLength(0)
    expect(warnings.filter((w) => w.code === FALLBACK)).toHaveLength(0)
    expect(container.querySelector('tbody')?.textContent).toBe('apple1pear2')
  })

  it('a document error is not mistaken for a worker problem: no fallback, the error comes through', async () => {
    const warnings: RenderWarning[] = []
    const err = await renderDocument({
      container: mount(),
      source: small(),
      type: 'xlsx',
      limits: { maxUncompressedBytes: 100 },
      onWarning: (w) => warnings.push(w),
    }).catch((e: unknown) => e)
    expect(err).toMatchObject({ code: 'ARCHIVE_TOO_LARGE' })
    expect(warnings.filter((w) => w.code === FALLBACK)).toHaveLength(0)
  })
})

/** Everything a user can see or take from a rendered workbook, as plain data. */
async function snapshot(result: RenderResult, container: HTMLElement) {
  const html = () => container.querySelector('.odv-xlsx')!.innerHTML.replace(/odv-cell-\d+-/g, 'odv-cell-')
  const first = html()
  const search = await result.search!.search('apple')
  const hits = search.matches.map((m) => m.page)
  await result.search!.select(search.matches.length - 1)
  const afterSelect = html()
  await result.goToPage!(1)
  return {
    meta: result.meta,
    first,
    afterSelect,
    hits,
    text: await result.getText!(),
    text2: await result.getText!(2),
    print: result.getPrintHtml!(),
    tabs: Array.from(container.querySelectorAll('[role="tab"]')).map((t) => t.textContent),
  }
}

describe('same result with and without the worker', () => {
  it('shows, searches, prints and exports a rich workbook identically', async () => {
    let bytes = makeWorkbook([
      {
        name: 'Data',
        rows: [
          ['Title', '', '', 'x'],
          ['apple', 1.5, 'https://example.test', '#Other!A1'],
          ['hidden row', 2, '', ''],
          ['pear', 3, 'apple pie', 'z'],
          ...Array.from({ length: 2600 }, (_, i) => [`row ${i}`, i, `apple ${i}`, '']),
        ],
        merges: ['A1:C1'],
        colWidths: [140, 80, 120, 90],
        hiddenCols: [3],
        hiddenRows: [2],
        links: { C2: 'https://example.test', D2: '#Other!A1' },
      },
      { name: 'Other', rows: [['an Apple', true], ['fig', 7]] },
      { name: 'Hidden sheet', rows: [['apple secret']], hidden: 1 },
    ])
    bytes = await patchXlsx(bytes, {
      fills: ['<patternFill patternType="solid"><fgColor rgb="FF99CCFF"/></patternFill>'],
      fonts: ['<b/><sz val="11"/><color rgb="FFC00000"/>'],
      xfs: ['fillId="2" applyFill="1"', 'fontId="1" applyFont="1"'],
      cellXf: { Data: { A2: 1, B2: 2, A4: 2, B1: 1 }, Other: { A1: 2 } },
      pane: { Data: '<pane xSplit="1" ySplit="1" topLeftCell="B2" state="frozen"/>' },
    })
    const withWorker = await open(bytes, { worker: true })
    const onPage = await open(bytes, { worker: false })
    const a = await snapshot(withWorker.result, withWorker.container)
    const b = await snapshot(onPage.result, onPage.container)
    expect(a.tabs).toEqual(['Data', 'Other'])
    expect(a.hits.length).toBeGreaterThan(3)
    expect(a.first).toContain('colspan="3"') // the merge
    expect(a.first).toMatch(/background-color: rgb\(153, 204, 255\)/) // a fill
    expect(a.first).toContain('odv-b') // a font style
    expect(a.first).toContain('odv-fz') // frozen panes
    expect(a.first).not.toContain('hidden row')
    expect(a.print).toContain('class="odv-print-table"')
    expect(b).toEqual(a)
    expect(onPage.warnings.map((w) => w.code)).toEqual(withWorker.warnings.map((w) => w.code))
  }, 60_000)

  it('copies the same cells from the sheet', async () => {
    const bytes = makeWorkbook([{ name: 'S', rows: [['a', 'b'], ['c', 'd'], ['e', 'f']] }])
    const out: string[] = []
    for (const worker of [true, false]) {
      const { container } = await open(bytes, { worker })
      const td = (r: number, c: number) => container.querySelector<HTMLElement>(`tbody tr[data-row="${r}"] td[data-col="${c}"]`)!
      td(0, 0).dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))
      td(1, 1).dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, shiftKey: true }))
      document.dispatchEvent(new MouseEvent('mouseup'))
      const ev = new ClipboardEvent('copy', { clipboardData: new DataTransfer(), bubbles: true, cancelable: true })
      container.querySelector('table')!.dispatchEvent(ev)
      out.push(ev.clipboardData!.getData('text/plain')) // not the constructor's DataTransfer: Firefox hands handlers a copy of it
    }
    expect(out[0]).toBe('a\tb\nc\td')
    expect(out[1]).toBe(out[0])
  })
})
