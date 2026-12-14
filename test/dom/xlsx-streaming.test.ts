import { describe, it, expect, vi, afterEach } from 'vitest'
import { renderDocument } from '../../src/core/render'
import { createVirtualTable, type TableSource } from '../../src/core/table/VirtualTable'
import { makeWorkbook } from '../helpers/xlsx-fixtures'

function mount(): HTMLDivElement {
  const el = document.createElement('div')
  Object.defineProperty(el, 'clientHeight', { value: 400, configurable: true })
  document.body.appendChild(el)
  return el
}

const bigBook = () => makeWorkbook([{ name: 'Big', rows: Array.from({ length: 5000 }, (_, r) => [`name ${r}`, r]) }])

describe('xlsx: rows that arrive after the first screen', () => {
  it('shows blank cells for a row whose chunk has not arrived, then fills them in', async () => {
    const container = mount()
    const result = await renderDocument({ container, source: bigBook(), type: 'xlsx' })
    const scroller = container.querySelector<HTMLElement>('.odv-table')!
    const rowText = (r: number) => container.querySelector(`tbody tr[data-row="${r}"]`)?.textContent
    // The first chunk is there at once.
    expect(rowText(0)).toBe('name 00')
    Object.defineProperty(scroller, 'scrollTop', { value: 28 * 4500, configurable: true })
    scroller.dispatchEvent(new Event('scroll'))
    await new Promise((r) => requestAnimationFrame(() => r(null)))
    // Far down, before the stream got there: a placeholder row, not an error.
    expect(container.querySelector('tbody tr[data-row="4500"]')).not.toBeNull()
    await vi.waitFor(() => expect(rowText(4500)).toBe('name 45004500'), { timeout: 15_000 })
    result.destroy()
  })

  it('preparePrint resolves when every row has arrived, and getPrintHtml then has them all', async () => {
    const container = mount()
    const result = await renderDocument({ container, source: bigBook(), type: 'xlsx' })
    await result.preparePrint!()
    const html = result.getPrintHtml!()
    expect(html).toContain('name 4999')
    expect(html.match(/<tr>/g)).toHaveLength(5001) // the header row and every data row
    result.destroy()
  })

  it('getText reads every row of every sheet from the engine, whatever has been streamed to the page', async () => {
    const container = mount()
    const result = await renderDocument({ container, source: bigBook(), type: 'xlsx' })
    const text = await result.getText!(1)
    expect(text.split('\n')).toHaveLength(5000)
    expect(text.endsWith('name 4999\t4999')).toBe(true)
    result.destroy()
  })

  it('releases the rows of a sheet that is no longer shown, and loads them again when it comes back', async () => {
    const bytes = makeWorkbook([
      { name: 'One', rows: Array.from({ length: 3000 }, (_, r) => [`one ${r}`]) },
      { name: 'Two', rows: [['two']] },
    ])
    const container = mount()
    const result = await renderDocument({ container, source: bytes, type: 'xlsx' })
    await result.preparePrint!() // sheet One is complete
    await result.goToPage!(2)
    expect(container.querySelector('tbody')?.textContent).toBe('two')
    await result.goToPage!(1)
    await result.preparePrint!()
    expect(result.getPrintHtml!()).toContain('one 2999')
    result.destroy()
  })

  it('ignores a sheet switch that was overtaken by a newer one', async () => {
    const bytes = makeWorkbook([
      { name: 'One', rows: [['one']] },
      { name: 'Two', rows: [['two']] },
      { name: 'Three', rows: [['three']] },
    ])
    const container = mount()
    const result = await renderDocument({ container, source: bytes, type: 'xlsx' })
    const first = result.goToPage!(2)
    const second = result.goToPage!(3)
    await Promise.all([first, second])
    expect(container.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe('Three')
    // Back to the shown sheet while another is still loading cancels that switch.
    const away = result.goToPage!(1)
    await result.goToPage!(3)
    await away
    expect(container.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe('Three')
    result.destroy()
  })

  it('does nothing after destroy: no table comes back, calls to the engine fail quietly', async () => {
    const container = mount()
    const result = await renderDocument({ container, source: bigBook(), type: 'xlsx' })
    result.destroy()
    expect(container.children).toHaveLength(0)
    await result.goToPage!(1)
    await expect(result.getText!()).rejects.toMatchObject({ name: 'AbortError' })
    expect((await result.search!.search('name')).total).toBe(0)
  })
})

describe('table copy while rows are still arriving', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('waits for the selected rows and then writes them with the async clipboard', async () => {
    let ready = false
    const rows = [['a', 'b'], ['c', 'd']]
    const source: TableSource = {
      rowCount: 2,
      colCount: 2,
      header: ['A', 'B'],
      colWidths: [80, 80],
      getRows: (s, e) => (ready ? rows.slice(s, e) : rows.slice(s, e).map(() => [])),
      rowsReady: () => ready,
      ensureRows: async () => {
        ready = true
      },
    }
    const host = mount()
    const table = createVirtualTable(host, source)
    table.select({ row: 0, col: 0 }, { row: 1, col: 1 })
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    vi.stubGlobal('ClipboardItem', undefined)
    const setData = vi.fn()
    const event = new Event('copy', { bubbles: true, cancelable: true }) as ClipboardEvent
    Object.defineProperty(event, 'clipboardData', { value: { setData } })
    host.querySelector('table')!.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    expect(setData).not.toHaveBeenCalled() // nothing synchronous: the rows were not there
    await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith('a\tb\nc\td'), { timeout: 10_000 })
    table.destroy()
    vi.unstubAllGlobals()
  })
})
