import { describe, it, expect, vi } from 'vitest'
import * as XLSX from '@e965/xlsx'
import { renderDocument } from '../../src/core/render'
import { makeWorkbook } from '../helpers/xlsx-fixtures'

function mount(): HTMLDivElement {
  const el = document.createElement('div')
  Object.defineProperty(el, 'clientHeight', { value: 400, configurable: true })
  document.body.appendChild(el)
  return el
}

const heads = (c: HTMLElement) => Array.from(c.querySelectorAll('thead th')).map((th) => th.textContent)
const bodyRows = (c: HTMLElement) =>
  Array.from(c.querySelectorAll('tbody tr[data-row]')).map((tr) => Array.from(tr.children).map((td) => td.textContent))

describe('xlsx: merged-cell search', () => {
  it('tags cells with data-col and finds the right cell after a horizontal merge', async () => {
    const bytes = makeWorkbook([{ name: 'S', rows: [['Title', '', 'target', 'tail'], ['a', 'b', 'c', 'd']], merges: ['A1:B1'] }])
    const container = mount()
    const result = await renderDocument({ container, source: bytes, type: 'xlsx' })
    expect(Array.from(container.querySelectorAll('tbody tr[data-row="0"] td')).map((td) => td.getAttribute('data-col'))).toEqual(['0', '2', '3'])
    expect(Array.from(container.querySelectorAll('thead th')).map((th) => th.getAttribute('data-col'))).toEqual(['0', '1', '2', '3'])
    const r = await result.search!.search('target')
    expect(r.total).toBe(1)
    const sel = await result.search!.select(0)
    expect((sel.element as Element).textContent).toBe('target')
    expect((sel.element as Element).getAttribute('data-col')).toBe('2')
    result.destroy()
  })
})

describe('xlsx: hidden rows and columns', () => {
  const rows = [
    ['a1', 'b1', 'c1', 'd1'],
    ['a2', 'b2', 'c2', 'd2'],
    ['a3', 'b3', 'c3', 'd3'],
    ['a4', 'b4', 'c4', 'd4'],
  ]

  it('round-trips hidden flags through write/read (what the renderer relies on)', () => {
    const wb = XLSX.read(makeWorkbook([{ name: 'S', rows, hiddenCols: [1], hiddenRows: [2] }]), { type: 'array', cellStyles: true })
    expect(wb.Sheets.S!['!cols']?.[1]?.hidden).toBe(true)
    expect(wb.Sheets.S!['!rows']?.[2]?.hidden).toBe(true)
  })

  it('hides them by default, keeping the true column letters', async () => {
    const container = mount()
    const warn = vi.fn()
    const result = await renderDocument({
      container,
      source: makeWorkbook([{ name: 'S', rows, hiddenCols: [1], hiddenRows: [2] }]),
      type: 'xlsx',
      onWarning: warn,
    })
    expect(heads(container)).toEqual(['A', 'C', 'D'])
    expect(bodyRows(container)).toEqual([
      ['a1', 'c1', 'd1'],
      ['a2', 'c2', 'd2'],
      ['a4', 'c4', 'd4'],
    ])
    const w = warn.mock.calls.map((c) => c[0]).filter((x) => x.code === 'xlsx/hidden-cells')
    expect(w).toHaveLength(1)
    expect(w[0].details).toEqual({ sheet: 'S', rows: 1, cols: 1 })
    result.destroy()
  })

  it('shows everything when xlsx.showHiddenCells is true (and does not warn)', async () => {
    const container = mount()
    const warn = vi.fn()
    const result = await renderDocument({
      container,
      source: makeWorkbook([{ name: 'S', rows, hiddenCols: [1], hiddenRows: [2] }]),
      type: 'xlsx',
      xlsx: { showHiddenCells: true },
      onWarning: warn,
    })
    expect(heads(container)).toEqual(['A', 'B', 'C', 'D'])
    expect(bodyRows(container)).toHaveLength(4)
    expect(warn.mock.calls.filter((c) => c[0].code === 'xlsx/hidden-cells')).toHaveLength(0)
    result.destroy()
  })

  it('warns once per sheet even when the sheet is shown again', async () => {
    const container = mount()
    const warn = vi.fn()
    const bytes = makeWorkbook([
      { name: 'One', rows, hiddenRows: [0] },
      { name: 'Two', rows: [['x']] },
    ])
    const result = await renderDocument({ container, source: bytes, type: 'xlsx', onWarning: warn })
    await result.goToPage!(2)
    result.goToPage!(1)
    expect(warn.mock.calls.filter((c) => c[0].code === 'xlsx/hidden-cells')).toHaveLength(1)
    result.destroy()
  })

  it('maps visible rows to real ones across runs, and searches only what is shown', async () => {
    const big = Array.from({ length: 3000 }, (_, r) => [`row${r}`, `secret${r}`, `x${r}`])
    const hiddenRows = big.map((_, r) => r).filter((r) => r % 2 === 1)
    const container = mount()
    const result = await renderDocument({
      container,
      source: makeWorkbook([{ name: 'S', rows: big, hiddenRows, hiddenCols: [1] }]),
      type: 'xlsx',
    })
    expect(bodyRows(container).slice(0, 3)).toEqual([['row0', 'x0'], ['row2', 'x2'], ['row4', 'x4']])
    expect((await result.search!.search('secret')).total).toBe(0)
    expect((await result.search!.search('row1999')).total).toBe(0) // odd => hidden
    const hit = await result.search!.search('row2000')
    expect(hit.total).toBe(1)
    const sel = await result.search!.select(0)
    expect((sel.element as Element).textContent).toBe('row2000')
    result.destroy()
  })

  it('keeps truncation counts based on parsed vs total rows, not hidden ones', async () => {
    const big = Array.from({ length: 100 }, (_, r) => [r])
    const container = mount()
    const result = await renderDocument({
      container,
      source: makeWorkbook([{ name: 'S', rows: big, hiddenRows: [0, 1, 2] }]),
      type: 'xlsx',
      xlsx: { maxRows: 50 },
    })
    expect(result.meta.truncated).toEqual({ rows: 50, total: 100 })
    expect(container.querySelector('.odv-table-notice')?.textContent).toMatch(/50 of 100/)
    result.destroy()
  })

  it('remaps merges to the visible cells they cover', async () => {
    // A1:D1 merged, column B hidden => 3 visible cells.
    const container = mount()
    const result = await renderDocument({
      container,
      source: makeWorkbook([{ name: 'S', rows: [['Title', '', '', ''], ['a', 'b', 'c', 'd']], merges: ['A1:D1'], hiddenCols: [1] }]),
      type: 'xlsx',
    })
    const first = container.querySelector('tbody tr[data-row="0"]')!
    expect(first.children).toHaveLength(1)
    expect((first.children[0] as HTMLTableCellElement).colSpan).toBe(3)
    expect(first.textContent).toBe('Title')
    result.destroy()
  })

  it('shows a merged value in the first visible cell when its anchor is hidden', async () => {
    // A1:C1 merged with A hidden => value shows in B (colspan 2).
    const container = mount()
    const result = await renderDocument({
      container,
      source: makeWorkbook([{ name: 'S', rows: [['Title', '', '', 'z'], ['a', 'b', 'c', 'd']], merges: ['A1:C1'], hiddenCols: [0] }]),
      type: 'xlsx',
    })
    expect(heads(container)).toEqual(['B', 'C', 'D'])
    const first = container.querySelector('tbody tr[data-row="0"]')!
    expect(Array.from(first.children).map((c) => c.textContent)).toEqual(['Title', 'z'])
    expect((first.children[0] as HTMLTableCellElement).colSpan).toBe(2)
    expect((await result.search!.search('Title')).total).toBe(1)
    result.destroy()
  })

  it('does the same when the anchor ROW is hidden (vertical merge)', async () => {
    const container = mount()
    const result = await renderDocument({
      container,
      source: makeWorkbook([{ name: 'S', rows: [['Tall', 'x'], ['', 'y'], ['', 'z']], merges: ['A1:A3'], hiddenRows: [0] }]),
      type: 'xlsx',
    })
    expect(bodyRows(container)).toEqual([['Tall', 'y'], ['', 'z']])
    result.destroy()
  })

  it('drops merges whose cells are all hidden', async () => {
    const container = mount()
    const result = await renderDocument({
      container,
      source: makeWorkbook([{ name: 'S', rows: [['T', '', 'c'], ['a', 'b', 'c']], merges: ['A1:B1'], hiddenCols: [0, 1] }]),
      type: 'xlsx',
    })
    expect(bodyRows(container)).toEqual([['c'], ['c']])
    result.destroy()
  })
})

describe('xlsx: tabs and viewer state', () => {
  const bytes = makeWorkbook([
    { name: 'One', rows: [['apple']] },
    { name: 'Two', rows: [['banana']] },
  ])

  it('clicking a tab switches sheet and calls onNavigate(index + 1)', async () => {
    const container = mount()
    const onNavigate = vi.fn()
    const result = await renderDocument({ container, source: bytes, type: 'xlsx', onNavigate })
    container.querySelectorAll<HTMLElement>('[role="tab"]')[1]!.click()
    await vi.waitFor(() => expect(onNavigate).toHaveBeenCalledWith(2), { timeout: 10_000 }) // the sheet's rows are fetched first
    expect(container.querySelector('tbody')?.textContent).toBe('banana')
    result.destroy()
  })

  it('showSheet is a no-op when the sheet is already active', async () => {
    const container = mount()
    const result = await renderDocument({ container, source: bytes, type: 'xlsx' })
    const table = container.querySelector('.odv-table')
    result.goToPage!(1)
    expect(container.querySelector('.odv-table')).toBe(table) // not rebuilt
    result.destroy()
  })

  it('reports the active sheet as the search page', async () => {
    const container = mount()
    const result = await renderDocument({ container, source: bytes, type: 'xlsx' })
    await result.goToPage!(2)
    const r = await result.search!.search('banana')
    expect(r.matches.map((m) => m.page)).toEqual([2])
    expect((await result.search!.select(0)).page).toBe(2)
    result.destroy()
  })
})
