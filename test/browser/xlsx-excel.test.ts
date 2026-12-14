/**
 * Spreadsheets that behave like Excel, in a real engine: frozen panes that stay
 * put while scrolling, cell selection with keyboard and copy, hyperlinks and
 * all-sheet search through the viewer, and rendering speed on big sheets.
 */
import { describe, it, expect, afterEach } from 'vitest'
import { createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { createViewer, renderDocument } from '../../src/core'
import { DocViewer, type ViewerHandle } from '../../src/react'
import type { RenderResult, ViewerController } from '../../src/core'
import { makeWorkbook, patchXlsx } from '../helpers/xlsx-fixtures'

let result: RenderResult | undefined
let viewer: ViewerController | undefined
let box: HTMLDivElement | undefined
let reactRoot: Root | undefined
afterEach(() => {
  reactRoot?.unmount()
  reactRoot = undefined
  result?.destroy()
  viewer?.destroy()
  result = viewer = undefined
  box?.remove()
  box = undefined
})

function mount(height = 400, width = 700): HTMLDivElement {
  box = document.createElement('div')
  box.style.cssText = `width:${width}px;height:${height}px;position:relative`
  document.body.appendChild(box)
  return box
}
const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(null))))
async function until(cond: () => boolean, timeout = 10_000): Promise<void> {
  const start = performance.now()
  while (!cond()) {
    if (performance.now() - start > timeout) throw new Error('timeout')
    await new Promise((r) => setTimeout(r, 20))
  }
}
const rowsOf = (n: number, cols = 6) => Array.from({ length: n }, (_, r) => Array.from({ length: cols }, (_, c) => `r${r}c${c}`))
const td = (r: number, c: number) => box!.querySelector<HTMLElement>(`tbody tr[data-row="${r}"] td[data-col="${c}"]`)
const scroller = () => box!.querySelector<HTMLElement>('.odv-table')!
const grid = () => box!.querySelector<HTMLElement>('table')!
const key = (k: string, init: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init })
  grid().dispatchEvent(e)
  return e
}

describe('frozen panes (real layout)', () => {
  it('keeps the frozen rows under the header and the frozen columns at the left while scrolling both ways', async () => {
    const bytes = await patchXlsx(makeWorkbook([{ name: 'S', rows: rowsOf(500, 14), colWidths: Array(14).fill(120) }]), {
      pane: { S: '<pane xSplit="1" ySplit="2" topLeftCell="B3" activePane="bottomRight" state="frozen"/>' },
    })
    mount()
    result = await renderDocument({ container: box!, source: bytes, type: 'xlsx' })
    const sc = scroller()
    expect(sc.scrollHeight).toBeGreaterThan(sc.clientHeight) // the table itself scrolls
    sc.scrollTop = 28 * 300
    sc.scrollLeft = 400
    await frame()
    await until(() => td(300, 3) !== null)

    const box0 = sc.getBoundingClientRect()
    const head = sc.querySelector('thead th[data-col="3"]')!.getBoundingClientRect()
    expect(Math.abs(head.top - box0.top)).toBeLessThan(2) // header sticks to the top
    const f0 = td(0, 3)!.getBoundingClientRect()
    const f1 = td(1, 3)!.getBoundingClientRect()
    expect(Math.abs(f0.top - (box0.top + 28))).toBeLessThan(2) // frozen rows right under it
    expect(Math.abs(f1.top - (box0.top + 56))).toBeLessThan(2)
    const col = td(300, 0)!.getBoundingClientRect()
    expect(Math.abs(col.left - box0.left)).toBeLessThan(2) // frozen column at the left edge
    const corner = td(0, 0)!.getBoundingClientRect()
    expect(Math.abs(corner.left - box0.left)).toBeLessThan(2)
    expect(Math.abs(corner.top - (box0.top + 28))).toBeLessThan(2)
    const headCorner = sc.querySelector('thead th[data-col="0"]')!.getBoundingClientRect()
    expect(Math.abs(headCorner.left - box0.left)).toBeLessThan(2)
    expect(Math.abs(headCorner.top - box0.top)).toBeLessThan(2)

    // Divider after the last frozen row / column, and opaque so scrolled content never shows through.
    expect(getComputedStyle(td(1, 3)!).borderBottomWidth).toBe('2px')
    expect(getComputedStyle(td(300, 0)!).borderRightWidth).toBe('2px')
    expect(getComputedStyle(td(0, 0)!).backgroundColor).not.toBe('rgba(0, 0, 0, 0)')
    // Unfrozen cells did scroll away.
    expect(td(300, 3)!.getBoundingClientRect().left).toBeLessThan(box0.left + 400)
    expect(td(300, 0)!.textContent).toBe('r300c0')
  })

  it('does not stick anything when no pane is stored', async () => {
    mount()
    result = await renderDocument({ container: box!, source: makeWorkbook([{ name: 'S', rows: rowsOf(300) }]), type: 'xlsx' })
    scroller().scrollTop = 28 * 200
    await frame()
    await until(() => td(200, 0) !== null)
    expect(td(0, 0)).toBeNull()
    expect(getComputedStyle(td(200, 0)!).position).toBe('static')
  })

  it('ignores a pane that fills more than half of a short viewport', async () => {
    const bytes = await patchXlsx(makeWorkbook([{ name: 'S', rows: rowsOf(300) }]), { pane: { S: '<pane ySplit="5" state="frozen"/>' } })
    mount(240) // header + 5 rows = 168px of a 240px box (minus tabs)
    result = await renderDocument({ container: box!, source: bytes, type: 'xlsx' })
    await frame()
    expect(box!.querySelector('.odv-fz-r')).toBeNull()
  })
})

describe('frozen panes inside the DocViewer stage', () => {
  it('sticks the header, the frozen row and the frozen column to the stage that scrolls', async () => {
    const bytes = await patchXlsx(makeWorkbook([{ name: 'S', rows: rowsOf(500, 14), colWidths: Array(14).fill(120) }]), {
      pane: { S: '<pane xSplit="1" ySplit="1" state="frozen"/>' },
    })
    box = document.createElement('div')
    document.body.appendChild(box)
    reactRoot = createRoot(box)
    let handle: ViewerHandle | null = null
    reactRoot.render(createElement(DocViewer, { ref: (h: ViewerHandle | null) => (handle = h), source: bytes, type: 'xlsx', pagination: true, height: 420 }))
    await until(() => handle?.getState().status === 'loaded')
    await until(() => td(0, 0) !== null)
    const stage = box.querySelector<HTMLElement>('.odv-pg-stage')!
    expect(stage.scrollHeight).toBeGreaterThan(stage.clientHeight) // the stage, not the table, scrolls
    stage.style.scrollBehavior = 'auto'
    stage.scrollTop = 28 * 200
    stage.scrollLeft = 300
    await frame()
    await until(() => td(210, 3) !== null)
    const top = box.querySelector('.odv-xlsx-tabs')!.getBoundingClientRect().bottom // the tab bar sticks above the header
    const left = stage.getBoundingClientRect().left
    expect(Math.abs(box.querySelector('thead th[data-col="3"]')!.getBoundingClientRect().top - top)).toBeLessThan(2)
    expect(Math.abs(td(0, 3)!.getBoundingClientRect().top - (top + 28))).toBeLessThan(2)
    expect(Math.abs(td(210, 0)!.getBoundingClientRect().left - left)).toBeLessThan(2)
    // Keys stay in the grid: the stage's shortcuts do not see them.
    grid().focus()
    const e = key('ArrowDown')
    expect(e.defaultPrevented).toBe(true)
  })
})

describe.each(['light', 'dark'] as const)('sheet tabs stay on top inside the DocViewer stage (%s)', (theme) => {
  const mountViewer = async (): Promise<{ stage: HTMLElement; handle: ViewerHandle }> => {
    const bytes = await patchXlsx(
      makeWorkbook([
        { name: 'Index', rows: [['jump', 'C300']], links: { A1: '#Data!C300' }, colWidths: [120, 120] },
        { name: 'Data', rows: rowsOf(500, 14), colWidths: Array(14).fill(120) },
        { name: 'Other', rows: [['x']] },
      ]),
      { pane: { Data: '<pane xSplit="1" ySplit="2" state="frozen"/>', Index: '<pane ySplit="1" state="frozen"/>' } },
    )
    box = document.createElement('div')
    document.body.appendChild(box)
    reactRoot = createRoot(box)
    let handle: ViewerHandle | null = null
    reactRoot.render(createElement(DocViewer, { ref: (h: ViewerHandle | null) => (handle = h), source: bytes, type: 'xlsx', pagination: true, height: 420, theme }))
    await until(() => handle?.getState().status === 'loaded')
    await until(() => td(0, 0) !== null)
    const stage = box.querySelector<HTMLElement>('.odv-pg-stage')!
    stage.style.scrollBehavior = 'auto'
    return { stage, handle: handle! }
  }
  const tabs = () => box!.querySelector<HTMLElement>('.odv-xlsx-tabs')!
  const tabTab = (i: number) => box!.querySelectorAll<HTMLElement>('[role="tab"]')[i]!

  /** Everything that sticks sits right under the previous layer; the tab bar is opaque and on top. */
  function expectStack(stage: HTMLElement, frozenRows: number): number {
    const top = stage.getBoundingClientRect().top
    const t = tabs().getBoundingClientRect()
    expect(Math.abs(t.top - top)).toBeLessThan(2)
    expect(getComputedStyle(tabs()).backgroundColor).not.toBe('rgba(0, 0, 0, 0)')
    const th = box!.querySelector('thead th[data-col="3"]')!.getBoundingClientRect()
    expect(Math.abs(th.top - t.bottom)).toBeLessThan(2)
    for (let i = 0; i < frozenRows; i++) expect(Math.abs(td(i, 3)!.getBoundingClientRect().top - (t.bottom + 28 * (i + 1)))).toBeLessThan(2)
    // The topmost thing at the tab bar's centre is the bar itself, not a cell scrolled under it.
    const hit = document.elementFromPoint(Math.max(t.left, stage.getBoundingClientRect().left) + 5, t.top + t.height / 2)
    expect(tabs().contains(hit)).toBe(true)
    return t.bottom + 28 * (frozenRows + 1)
  }

  it('keeps the tab bar, header and frozen rows stacked while the stage scrolls', async () => {
    const { stage } = await mountViewer()
    tabTab(1).click()
    await until(() => td(0, 0)?.textContent === 'r0c0')
    expect(stage.scrollHeight).toBeGreaterThan(stage.clientHeight)
    stage.scrollTop = 28 * 250
    stage.scrollLeft = 200
    await frame()
    await until(() => td(260, 3) !== null)
    expectStack(stage, 2)
    // The tab bar still works from down here.
    tabTab(2).click()
    await until(() => box!.querySelector('[role="tab"][aria-selected="true"]')!.textContent === 'Other')
  })

  it('an internal link lands the target cell below the tab bar, header and frozen rows', async () => {
    const { stage } = await mountViewer()
    td(0, 0)!.querySelector<HTMLAnchorElement>('a')!.click()
    await until(() => td(299, 2)?.classList.contains('odv-active') === true)
    await frame()
    const below = expectStack(stage, 2)
    const r = td(299, 2)!.getBoundingClientRect()
    expect(r.top).toBeGreaterThanOrEqual(below - 2)
    expect(r.bottom).toBeLessThanOrEqual(stage.getBoundingClientRect().bottom + 2)
  })

  it('a search jump lands the match below everything that sticks, and so does keyboard movement', async () => {
    const { stage, handle } = await mountViewer()
    tabTab(1).click()
    await until(() => td(0, 0)?.textContent === 'r0c0')
    await handle.search('r400c5')
    await until(() => td(400, 5) !== null)
    await frame()
    await new Promise((r) => setTimeout(r, 200))
    const below = expectStack(stage, 2)
    const r = td(400, 5)!.getBoundingClientRect()
    expect(r.top).toBeGreaterThanOrEqual(below - 2)
    expect(r.bottom).toBeLessThanOrEqual(stage.getBoundingClientRect().bottom + 2)
    // Arrow up towards the sticky layers: the active cell stops below them.
    td(400, 5)!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))
    for (let i = 0; i < 25; i++) key('ArrowUp')
    await frame()
    await new Promise((r) => setTimeout(r, 100))
    const a = td(375, 5)!.getBoundingClientRect()
    expect(a.top).toBeGreaterThanOrEqual(below - 2)
  })
})

describe('selection and copy (real events)', () => {
  it('selects with the mouse, extends with Shift+arrows and copies TSV + HTML through a real copy event', async () => {
    mount()
    result = await renderDocument({ container: box!, source: makeWorkbook([{ name: 'S', rows: rowsOf(400, 5) }]), type: 'xlsx' })
    await frame()
    td(2, 1)!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))
    expect(document.activeElement).toBe(grid()) // focus is on the grid so keys reach it
    expect(td(2, 1)!.classList.contains('odv-active')).toBe(true)
    key('ArrowDown', { shiftKey: true })
    key('ArrowRight', { shiftKey: true })
    expect(box!.querySelectorAll('td.odv-sel').length).toBe(4)
    expect(getComputedStyle(td(3, 2)!).boxShadow).not.toBe('none') // --odv-selection overlay
    expect(getComputedStyle(td(2, 1)!).outlineStyle).toBe('solid') // the active cell is outlined

    const dt = new DataTransfer()
    const ev = new ClipboardEvent('copy', { clipboardData: dt, bubbles: true, cancelable: true })
    grid().dispatchEvent(ev)
    expect(ev.defaultPrevented).toBe(true)
    // `ev.clipboardData`, not `dt`: Firefox hands the handler a copy of the DataTransfer given to the constructor.
    expect(ev.clipboardData!.getData('text/plain')).toBe('r2c1\tr2c2\nr3c1\tr3c2')
    expect(ev.clipboardData!.getData('text/html')).toContain('<td>r3c2</td>')
  })

  it('Ctrl+A then copy returns every row, including those never rendered', async () => {
    mount()
    result = await renderDocument({ container: box!, source: makeWorkbook([{ name: 'S', rows: rowsOf(3000, 3) }]), type: 'xlsx' })
    await result.preparePrint!() // every row has reached the page (a copy that comes earlier waits for them and uses the async clipboard)
    await frame()
    grid().focus()
    const e = key('a', { ctrlKey: true })
    expect(e.defaultPrevented).toBe(true)
    const ev = new ClipboardEvent('copy', { clipboardData: new DataTransfer(), bubbles: true, cancelable: true })
    grid().dispatchEvent(ev)
    const lines = ev.clipboardData!.getData('text/plain').split('\n') // not the constructor's DataTransfer: Firefox copies it
    expect(lines).toHaveLength(3000)
    expect(lines[2999]).toBe('r2999c0\tr2999c1\tr2999c2')
    expect(box!.querySelectorAll('tbody tr[data-row]').length).toBeLessThan(150)
  })

  it('keyboard navigation scrolls the active cell into view without hiding it under frozen rows', async () => {
    const bytes = await patchXlsx(makeWorkbook([{ name: 'S', rows: rowsOf(400, 4) }]), { pane: { S: '<pane ySplit="2" state="frozen"/>' } })
    mount()
    result = await renderDocument({ container: box!, source: bytes, type: 'xlsx' })
    await frame()
    grid().focus()
    key('ArrowDown') // A1
    for (let i = 0; i < 40; i++) key('ArrowDown')
    await frame()
    const cell = td(40, 0)!
    const sc = scroller().getBoundingClientRect()
    const r = cell.getBoundingClientRect()
    expect(r.top).toBeGreaterThanOrEqual(sc.top + 28 * 3 - 2) // below header + the two frozen rows
    expect(r.bottom).toBeLessThanOrEqual(sc.bottom + 2)
    key('ArrowDown', { ctrlKey: true })
    await frame()
    await until(() => td(399, 0) !== null)
    expect(td(399, 0)!.classList.contains('odv-active')).toBe(true)
  })

  it('arrow keys never page the viewer, but Escape with no selection still reaches it', async () => {
    mount()
    const sheets = makeWorkbook([
      { name: 'One', rows: rowsOf(10) },
      { name: 'Two', rows: rowsOf(10) },
    ])
    viewer = createViewer({ host: box!, scrollElement: box!, pagination: true })
    await viewer.load(sheets, { type: 'xlsx' })
    let seen = 0
    document.addEventListener('keydown', () => seen++)
    grid().focus()
    key('ArrowRight')
    key('ArrowDown')
    expect(seen).toBe(0)
    expect(viewer.getPage()).toBe(1)
    key('Escape') // clears the selection: handled here
    expect(seen).toBe(0)
    key('Escape') // nothing left to clear: bubbles up
    expect(seen).toBe(1)
  })
})

describe('hyperlinks (real DOM)', () => {
  it('opens web links safely and jumps to internal ones', async () => {
    mount()
    const bytes = makeWorkbook([
      { name: 'Index', rows: [['site', 'jump']], links: { A1: 'https://example.com/', B1: '#Data!C4' } },
      { name: 'Data', rows: rowsOf(30, 5) },
    ])
    result = await renderDocument({ container: box!, source: bytes, type: 'xlsx' })
    const a = td(0, 0)!.querySelector('a')!
    expect(a.href).toBe('https://example.com/')
    expect(a.relList.contains('noopener')).toBe(true)
    expect(getComputedStyle(a).textDecorationLine).toBe('underline')
    td(0, 1)!.querySelector<HTMLAnchorElement>('a')!.click()
    await until(() => td(3, 2)?.classList.contains('odv-active') === true)
    expect(td(3, 2)!.textContent).toBe('r3c2')
  })
})

describe('search across sheets through the viewer', () => {
  it('moves to the sheet holding the match, keeps the total when the page changes and steps through all sheets', async () => {
    mount(500, 800)
    const sheets = makeWorkbook([
      { name: 'One', rows: [['alpha', 'needle one']] },
      { name: 'Two', rows: [['beta']] },
      { name: 'Three', rows: [['gamma'], ['a needle here'], ['needle again']] },
    ])
    viewer = createViewer({ host: box!, scrollElement: box!, pagination: true })
    await viewer.load(sheets, { type: 'xlsx' })
    expect(await viewer.search('needle')).toBe(3)
    expect(viewer.getPage()).toBe(1)
    expect(viewer.getState().search.current).toBe(1)
    await viewer.findNext()
    expect(viewer.getPage()).toBe(3) // 'Two' has no match: straight to the third sheet
    expect(box!.querySelector('[role="tab"][aria-selected="true"]')!.textContent).toBe('Three')
    expect(viewer.getState().search).toMatchObject({ total: 3, current: 2 })
    await viewer.findNext()
    expect(viewer.getState().search).toMatchObject({ total: 3, current: 3 })
    viewer.goToPage(2) // the user flips sheets: the document-wide result survives
    await new Promise((r) => setTimeout(r, 100))
    expect(viewer.getState().search).toMatchObject({ total: 3, current: 3 })
    await viewer.findNext() // wraps to the first match on sheet 1
    expect(viewer.getPage()).toBe(1)
  })
})

describe('performance', () => {
  it('opens 100k styled rows and scrolls through them quickly', async () => {
    const n = 100_000
    const plain = makeWorkbook([{ name: 'Big', rows: Array.from({ length: n }, (_, r) => [`row ${r}`, r, r / 3, 'text']) }])
    const bytes = await patchXlsx(plain, {
      fills: ['<patternFill patternType="solid"><fgColor rgb="FF3366CC"/></patternFill>', '<patternFill patternType="solid"><fgColor theme="0" tint="-0.15"/></patternFill>'],
      xfs: ['fillId="2"', 'fillId="3"'],
      cellXf: { Big: Object.fromEntries(Array.from({ length: n }, (_, r) => [`${r % 2 ? 'A' : 'B'}${r + 1}`, (r % 2) + 1])) },
    })
    mount(600, 900)
    const t0 = performance.now()
    result = await renderDocument({ container: box!, source: bytes, type: 'xlsx' })
    const opened = performance.now() - t0
    const sc = scroller()
    const t1 = performance.now()
    for (let i = 1; i <= 40; i++) {
      sc.scrollTop = i * 28 * 2400
      await frame()
    }
    const perScroll = (performance.now() - t1) / 40
    await until(() => td(Math.floor(sc.scrollTop / 28) + 3, 0) !== null)
    console.log(`[perf] 100k styled rows: open ${opened.toFixed(0)} ms; scroll+render ${perScroll.toFixed(1)} ms per frame-pair`)
    expect(perScroll).toBeLessThan(150)
    expect(opened).toBeLessThan(20_000)
    // Rows far down come from the engine a moment after the scroll jumped there.
    const filled = () => [...box!.querySelectorAll<HTMLElement>('tbody td[data-col="0"]')].filter((c) => c.style.backgroundColor)
    await until(() => filled().length > 10, 20_000)
    expect(filled().length).toBeGreaterThan(10)
  }, 60_000)
})
