import { describe, it, expect, vi } from 'vitest'
import { createVirtualTable, type TableSource } from '../../src/core/table/VirtualTable'
import { renderDocument } from '../../src/core/render'

function mount(): HTMLDivElement {
  const el = document.createElement('div')
  document.body.appendChild(el)
  return el
}

/** 1000 rows x 4 columns of `r{row}c{col}`, with a header. */
function source(extra: Partial<TableSource> = {}): TableSource {
  return {
    rowCount: 1000,
    colCount: 4,
    header: ['A', 'B', 'C', 'D'],
    getRows: (a, b) => Array.from({ length: Math.max(0, b - a) }, (_, i) => [0, 1, 2, 3].map((c) => `r${a + i}c${c}`)),
    ...extra,
  }
}

const td = (el: HTMLElement, r: number, c: number) => el.querySelector<HTMLElement>(`tbody tr[data-row="${r}"] td[data-col="${c}"]`)!
const selected = (el: HTMLElement) => [...el.querySelectorAll('td.odv-sel')].map((x) => x.textContent)
const down = (el: Element, init: MouseEventInit = {}) => el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, ...init }))
const key = (el: Element, k: string, init: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init })
  el.dispatchEvent(e)
  return e
}
function copy(el: Element): { data: Record<string, string>; prevented: boolean } {
  const data: Record<string, string> = {}
  const e = new Event('copy', { bubbles: true, cancelable: true })
  Object.defineProperty(e, 'clipboardData', { value: { setData: (t: string, v: string) => (data[t] = v) } })
  el.dispatchEvent(e)
  return { data, prevented: e.defaultPrevented }
}

describe('table selection', () => {
  it('exposes grid semantics and is focusable', () => {
    const host = mount()
    const t = createVirtualTable(host, source(), { ariaLabel: 'Data' })
    const table = host.querySelector('table')!
    expect(table.getAttribute('role')).toBe('grid')
    expect(table.tabIndex).toBe(0)
    expect(table.getAttribute('aria-multiselectable')).toBe('true')
    expect(table.getAttribute('aria-rowcount')).toBe('1001')
    expect(table.getAttribute('aria-colcount')).toBe('4')
    expect(host.querySelector('tbody tr[data-row="0"]')!.getAttribute('aria-rowindex')).toBe('2')
    t.destroy()
  })

  it('click selects a cell (aria-selected, active outline), Shift+click extends, Escape clears', () => {
    const host = mount()
    const t = createVirtualTable(host, source())
    down(td(host, 2, 1))
    expect(selected(host)).toEqual(['r2c1'])
    expect(td(host, 2, 1).classList.contains('odv-active')).toBe(true)
    expect(td(host, 2, 1).getAttribute('aria-selected')).toBe('true')
    expect(host.querySelector('table')!.getAttribute('aria-activedescendant')).toBe(td(host, 2, 1).id)

    down(td(host, 4, 2), { shiftKey: true })
    expect(selected(host)).toHaveLength(6)
    expect(td(host, 2, 1).classList.contains('odv-active')).toBe(true) // the anchor stays active
    expect(t.getSelection()!.range).toEqual({ r0: 2, c0: 1, r1: 4, c1: 2 })

    down(td(host, 0, 0)) // a plain click collapses again
    expect(selected(host)).toEqual(['r0c0'])

    const esc = key(host.querySelector('table')!, 'Escape')
    expect(esc.defaultPrevented).toBe(true)
    expect(selected(host)).toEqual([])
    expect(t.getSelection()).toBeNull()
    expect(host.querySelector('table')!.hasAttribute('aria-activedescendant')).toBe(false)
    t.destroy()
  })

  it('Escape with nothing selected is left to the viewer', () => {
    const host = mount()
    const t = createVirtualTable(host, source())
    let reached = false
    host.addEventListener('keydown', () => (reached = true))
    const e = key(host.querySelector('table')!, 'Escape')
    expect(e.defaultPrevented).toBe(false)
    expect(reached).toBe(true)
    t.destroy()
  })

  it('drag selects a range', () => {
    const host = mount()
    const t = createVirtualTable(host, source())
    down(td(host, 1, 0))
    td(host, 3, 2).dispatchEvent(new MouseEvent('mousemove', { bubbles: true, buttons: 1 }))
    expect(t.getSelection()!.range).toEqual({ r0: 1, c0: 0, r1: 3, c1: 2 })
    document.dispatchEvent(new MouseEvent('mouseup'))
    td(host, 5, 3).dispatchEvent(new MouseEvent('mousemove', { bubbles: true, buttons: 1 }))
    expect(t.getSelection()!.range).toEqual({ r0: 1, c0: 0, r1: 3, c1: 2 }) // released: no more dragging
    t.destroy()
  })

  it('arrow keys move the active cell, Shift+arrows extend, and the viewer never sees them', () => {
    const host = mount()
    const t = createVirtualTable(host, source())
    const table = host.querySelector('table')!
    let leaked = 0
    document.addEventListener('keydown', () => leaked++)
    key(table, 'ArrowDown') // first press lands on A1
    expect(t.getSelection()!.anchor).toEqual({ row: 0, col: 0 })
    key(table, 'ArrowDown')
    key(table, 'ArrowRight')
    expect(t.getSelection()!.anchor).toEqual({ row: 1, col: 1 })
    key(table, 'ArrowDown', { shiftKey: true })
    key(table, 'ArrowDown', { shiftKey: true })
    key(table, 'ArrowRight', { shiftKey: true })
    expect(t.getSelection()!.range).toEqual({ r0: 1, c0: 1, r1: 3, c1: 2 })
    expect(t.getSelection()!.anchor).toEqual({ row: 1, col: 1 })
    key(table, 'ArrowUp') // moves from the active cell and collapses
    expect(t.getSelection()!.range).toEqual({ r0: 0, c0: 1, r1: 0, c1: 1 })
    key(table, 'ArrowUp')
    key(table, 'ArrowLeft')
    key(table, 'ArrowLeft')
    expect(t.getSelection()!.anchor).toEqual({ row: 0, col: 0 }) // clamped at the edge
    const e = key(table, 'ArrowDown', { ctrlKey: true }) // jump to the last row
    expect(t.getSelection()!.anchor).toEqual({ row: 999, col: 0 })
    expect(e.defaultPrevented).toBe(true)
    expect(leaked).toBe(0)
    t.destroy()
  })

  it('brings a far-away active cell into the rendered window', () => {
    const host = mount()
    const t = createVirtualTable(host, source())
    const table = host.querySelector('table')!
    key(table, 'ArrowDown', { metaKey: true })
    key(table, 'ArrowDown', { metaKey: true })
    expect(td(host, 999, 0)).not.toBeNull()
    expect(td(host, 999, 0).classList.contains('odv-active')).toBe(true)
    t.destroy()
  })

  it('skips cells covered by a merge when moving sideways', () => {
    const host = mount()
    const t = createVirtualTable(host, source({ merges: [{ r: 0, c: 1, rows: 1, cols: 2 }] }))
    const table = host.querySelector('table')!
    t.select({ row: 0, col: 0 })
    key(table, 'ArrowRight')
    expect(t.getSelection()!.anchor).toEqual({ row: 0, col: 1 })
    key(table, 'ArrowRight')
    expect(t.getSelection()!.anchor).toEqual({ row: 0, col: 3 }) // C is swallowed by B:C
    key(table, 'ArrowLeft')
    expect(t.getSelection()!.anchor).toEqual({ row: 0, col: 1 })
    t.destroy()
  })

  it('Ctrl/Cmd+A selects everything, and copy reads rows that are not rendered', () => {
    const host = mount()
    const t = createVirtualTable(host, source())
    const table = host.querySelector('table')!
    const e = key(table, 'a', { ctrlKey: true })
    expect(e.defaultPrevented).toBe(true)
    expect(t.getSelection()!.range).toEqual({ r0: 0, c0: 0, r1: 999, c1: 3 })
    expect(host.querySelectorAll('tbody tr[data-row]').length).toBeLessThan(200) // only a window exists in the DOM
    const { data, prevented } = copy(table)
    expect(prevented).toBe(true)
    const lines = data['text/plain']!.split('\n')
    expect(lines).toHaveLength(1000)
    expect(lines[0]).toBe('r0c0\tr0c1\tr0c2\tr0c3')
    expect(lines[999]).toBe('r999c0\tr999c1\tr999c2\tr999c3')
    expect(data['text/html']).toMatch(/^<table><tbody><tr><td>r0c0<\/td>/)
    expect((data['text/html']!.match(/<tr>/g) ?? []).length).toBe(1000)
    t.destroy()
  })

  it('copies a sub-range as TSV (quoting tabs, quotes and newlines) and HTML (escaped); no selection = native copy', () => {
    const host = mount()
    const rows = [['a', 'b\tc', 'x'], ['say "hi"', 'line1\nline2', '<b>&</b>']]
    const t = createVirtualTable(host, { rowCount: 2, colCount: 3, getRows: (a, b) => rows.slice(a, b) })
    const table = host.querySelector('table')!
    expect(copy(table).prevented).toBe(false)
    t.select({ row: 0, col: 0 }, { row: 1, col: 2 })
    const { data } = copy(table)
    expect(data['text/plain']).toBe('a\t"b\tc"\tx\n"say ""hi"""\t"line1\nline2"\t<b>&</b>')
    expect(data['text/html']).toContain('<td>&lt;b&gt;&amp;&lt;/b&gt;</td>')
    expect(data['text/html']).not.toContain('<b>')
    t.destroy()
  })

  it('keeps the selection painted when rows re-render, and drops it on clear', () => {
    const host = mount()
    const t = createVirtualTable(host, source())
    t.select({ row: 2, col: 0 }, { row: 3, col: 1 })
    t.refresh()
    expect(selected(host)).toEqual(['r2c0', 'r2c1', 'r3c0', 'r3c1'])
    t.clearSelection()
    t.refresh()
    expect(selected(host)).toEqual([])
    t.destroy()
  })

  it('works on CSV too', async () => {
    const host = mount()
    const csv = 'name,qty\nwidget,7\ngadget,9\n'
    const result = await renderDocument({ container: host, source: new TextEncoder().encode(csv), type: 'csv' })
    down(td(host, 0, 0))
    key(host.querySelector('table')!, 'ArrowDown', { shiftKey: true })
    expect(copy(host.querySelector('table')!).data['text/plain']).toBe('widget\ngadget')
    result.destroy()
  })

  it('does not leak document listeners after destroy', () => {
    const host = mount()
    const spy = vi.spyOn(document, 'removeEventListener')
    const t = createVirtualTable(host, source())
    down(td(host, 0, 0))
    t.destroy()
    expect(spy).toHaveBeenCalledWith('mousemove', expect.any(Function))
    spy.mockRestore()
  })
})
