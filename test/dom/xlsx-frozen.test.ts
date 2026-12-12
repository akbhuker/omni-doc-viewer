import { describe, it, expect } from 'vitest'
import * as XLSX from '@e965/xlsx'
import JSZip from 'jszip'
import { renderDocument } from '../../src/core/render'
import { parseFrozenPane, readFrozenPanes } from '../../src/core/renderers/xlsx/frozen'
import { makeWorkbook, patchXlsx } from '../helpers/xlsx-fixtures'

function mount(height = 400): HTMLDivElement {
  const el = document.createElement('div')
  Object.defineProperty(el, 'clientHeight', { value: height, configurable: true })
  document.body.appendChild(el)
  return el
}
const rowsOf = (n: number, cols = 4) => Array.from({ length: n }, (_, r) => Array.from({ length: cols }, (_, c) => `r${r}c${c}`))
const cell = (c: HTMLElement, r: number, col: number) =>
  c.querySelector<HTMLTableCellElement>(`tbody tr[data-row="${r}"] td[data-col="${col}"]`)

describe('parseFrozenPane', () => {
  it('reads frozen and frozenSplit panes from the head of a sheet', () => {
    const head = (pane: string) => `<worksheet><sheetViews><sheetView workbookViewId="0">${pane}</sheetView></sheetViews><sheetData><row/></sheetData>`
    expect(parseFrozenPane(head('<pane xSplit="2" ySplit="3" topLeftCell="C4" activePane="bottomRight" state="frozen"/>'))).toEqual({ rows: 3, cols: 2 })
    expect(parseFrozenPane(head('<pane ySplit="1" topLeftCell="A2" state="frozenSplit"/>'))).toEqual({ rows: 1, cols: 0 })
    expect(parseFrozenPane(head('<x:pane xSplit="1" state="frozen"/>'))).toEqual({ rows: 0, cols: 1 })
    expect(parseFrozenPane(head('<pane xSplit="1500" ySplit="900" state="split"/>'))).toBeUndefined() // a movable split, not frozen
    expect(parseFrozenPane(head(''))).toBeUndefined()
    // Nothing past <sheetData> is looked at.
    expect(parseFrozenPane('<worksheet><sheetData/><pane xSplit="1" state="frozen"/>')).toBeUndefined()
  })

  it('maps sheets to parts through the workbook rels, whatever the part names', async () => {
    const bytes = await patchXlsx(makeWorkbook([{ name: 'A & B', rows: [['x']] }, { name: 'Two', rows: [['y']] }]), {
      pane: { 'Two': '<pane ySplit="1" state="frozen"/>' },
    })
    // Rename the second part so only the rels can find it.
    const zip = await JSZip.loadAsync(bytes)
    zip.file('xl/worksheets/odd-name.xml', await zip.file('xl/worksheets/sheet2.xml')!.async('string'))
    zip.remove('xl/worksheets/sheet2.xml')
    zip.file('xl/_rels/workbook.xml.rels', (await zip.file('xl/_rels/workbook.xml.rels')!.async('string')).replace('worksheets/sheet2.xml', 'worksheets/odd-name.xml'))
    const out = await zip.generateAsync({ type: 'uint8array' })
    const wb = XLSX.read(out, { type: 'array', bookFiles: true })
    expect(readFrozenPanes((wb as any).files, wb.SheetNames)).toEqual([undefined, { rows: 1, cols: 0 }])
  })

  it('yields nothing for formats that are not zip workbooks', () => {
    expect(readFrozenPanes(undefined, ['S'])).toEqual([undefined])
    expect(readFrozenPanes({}, ['S'])).toEqual([undefined])
  })
})

describe('xlsx: frozen panes', () => {
  const frozen = async (pane: string, extra: Parameters<typeof makeWorkbook>[0][number] extends infer T ? Partial<T> : never = {}, n = 200) =>
    patchXlsx(makeWorkbook([{ name: 'S', rows: rowsOf(n), ...extra }]), { pane: { S: pane } })

  it('marks the frozen rows and columns sticky, with a divider, and keeps them while scrolled away', async () => {
    const container = mount()
    const bytes = await frozen('<pane xSplit="1" ySplit="2" topLeftCell="B3" activePane="bottomRight" state="frozen"/>')
    const result = await renderDocument({ container, source: bytes, type: 'xlsx' })
    expect(cell(container, 0, 0)!.classList.contains('odv-fz-r')).toBe(true)
    expect(cell(container, 0, 0)!.classList.contains('odv-fz-c')).toBe(true)
    expect(cell(container, 1, 2)!.classList.contains('odv-fz-r')).toBe(true)
    expect(cell(container, 1, 2)!.classList.contains('odv-fz-bottom')).toBe(true)
    expect(cell(container, 0, 2)!.classList.contains('odv-fz-bottom')).toBe(false)
    expect(cell(container, 5, 0)!.classList.contains('odv-fz-c')).toBe(true)
    expect(cell(container, 5, 0)!.classList.contains('odv-fz-right')).toBe(true)
    expect(cell(container, 5, 1)!.classList.contains('odv-fz-c')).toBe(false)
    expect(cell(container, 1, 0)!.style.top).toBe('56px') // header + 1 row
    expect(container.querySelector('thead th[data-col="0"]')!.classList.contains('odv-fz-c')).toBe(true)

    // Far down, the frozen rows are still in the DOM.
    const scroller = container.querySelector<HTMLElement>('.odv-table')!
    Object.defineProperty(scroller, 'scrollTop', { value: 28 * 150, configurable: true })
    scroller.dispatchEvent(new Event('scroll'))
    await new Promise((r) => requestAnimationFrame(() => r(null)))
    expect(cell(container, 0, 1)!.textContent).toBe('r0c1')
    expect(cell(container, 1, 1)!.textContent).toBe('r1c1')
    expect(cell(container, 150, 1)!.textContent).toBe('r150c1')
    expect(cell(container, 100, 1)).toBeNull() // the gap is a spacer
    result.destroy()
  })

  it('counts the frozen area from sheet row 1 / column A, and skips hidden rows and columns inside it', async () => {
    const container = mount()
    const bytes = await frozen('<pane xSplit="2" ySplit="3" state="frozen"/>', { hiddenRows: [1], hiddenCols: [0] }, 50)
    const result = await renderDocument({ container, source: bytes, type: 'xlsx' })
    // Rows 1 and 3 and column B stay frozen; hidden row 2 / column A are not rendered at all.
    expect(cell(container, 0, 0)!.textContent).toBe('r0c1')
    expect(cell(container, 0, 0)!.classList.contains('odv-fz-c')).toBe(true)
    expect(cell(container, 0, 0)!.classList.contains('odv-fz-right')).toBe(true)
    expect(cell(container, 0, 1)!.classList.contains('odv-fz-c')).toBe(false)
    expect(cell(container, 1, 0)!.textContent).toBe('r2c1')
    expect(cell(container, 1, 0)!.classList.contains('odv-fz-bottom')).toBe(true)
    expect(cell(container, 2, 0)!.classList.contains('odv-fz-r')).toBe(false)
    result.destroy()
  })

  it('ignores panes that would cover more than half the viewport', async () => {
    const container = mount()
    // happy-dom has no layout: the viewport falls back to window.innerHeight (768).
    const bytes = await frozen('<pane ySplit="14" state="frozen"/>') // 14 rows + header = 420px of 768
    const result = await renderDocument({ container, source: bytes, type: 'xlsx' })
    expect(container.querySelector('.odv-fz-r')).toBeNull()
    result.destroy()
  })

  it('does nothing without a pane, for an unfrozen split, or for formats without the XML', async () => {
    const plain = makeWorkbook([{ name: 'S', rows: rowsOf(20) }])
    const split = await frozen('<pane xSplit="1000" ySplit="1000" state="split"/>')
    for (const source of [plain, split]) {
      const container = mount()
      const result = await renderDocument({ container, source, type: 'xlsx' })
      expect(container.querySelector('.odv-fz-r, .odv-fz-c')).toBeNull()
      result.destroy()
    }
    const book = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rowsOf(5)), 'S')
    const xls = new Uint8Array(XLSX.write(book, { type: 'array', bookType: 'xls' }) as ArrayBuffer)
    const container = mount()
    const result = await renderDocument({ container, source: xls, type: 'xlsx' })
    expect(container.querySelector('tbody td')).not.toBeNull()
    expect(container.querySelector('.odv-fz-r, .odv-fz-c')).toBeNull()
    result.destroy()
  })
})
