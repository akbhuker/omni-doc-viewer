import { describe, it, expect, vi } from 'vitest'
import { renderDocument } from '../../src/core/render'
import { MAX_SEARCH_MATCHES } from '../../src/core/renderers/xlsx'
import { makeWorkbook } from '../helpers/xlsx-fixtures'

function mount(): HTMLDivElement {
  const el = document.createElement('div')
  Object.defineProperty(el, 'clientHeight', { value: 400, configurable: true })
  document.body.appendChild(el)
  return el
}
const activeTab = (c: HTMLElement) => c.querySelector('[role="tab"][aria-selected="true"]')?.textContent

const book = () =>
  makeWorkbook([
    { name: 'One', rows: [['apple', 'pear'], ['fig', 'apple pie']] },
    { name: 'Secret', rows: [['apple hidden']], hidden: 1 },
    { name: 'Three', rows: [['x'], ['y'], ['an Apple']] },
  ])

describe('xlsx: search across all sheets', () => {
  it('finds matches on every visible sheet, in sheet order, with page = sheet number', async () => {
    const container = mount()
    const result = await renderDocument({ container, source: book(), type: 'xlsx' })
    const r = await result.search!.search('apple')
    expect(r.total).toBe(3) // the hidden sheet is not searched
    expect(r.matches.map((m) => m.page)).toEqual([1, 1, 2]) // 'Three' is the second visible sheet
    expect(result.search!.scope).toBe('document')
    result.destroy()
  })

  it('does not match the synthetic column letters', async () => {
    const container = mount()
    const result = await renderDocument({ container, source: makeWorkbook([{ name: 'S', rows: [['x', 'y']] }]), type: 'xlsx' })
    expect((await result.search!.search('A')).total).toBe(0)
    result.destroy()
  })

  it('select() switches sheet, tells the viewer and highlights the cell', async () => {
    const container = mount()
    const onNavigate = vi.fn()
    const result = await renderDocument({ container, source: book(), type: 'xlsx', onNavigate })
    await result.search!.search('apple')
    expect(activeTab(container)).toBe('One')

    const sel = await result.search!.select(2)
    expect(sel.page).toBe(2)
    expect(activeTab(container)).toBe('Three')
    expect(onNavigate).toHaveBeenCalledWith(2)
    expect((sel.element as HTMLElement).dataset.col).toBe('0')
    expect((sel.element as Element).textContent).toBe('an Apple')

    // Back to the first sheet: no navigation event for a sheet that is already shown.
    onNavigate.mockClear()
    const first = await result.search!.select(1)
    expect(first.page).toBe(1)
    expect(activeTab(container)).toBe('One')
    expect(onNavigate).toHaveBeenCalledWith(1)
    expect((first.element as Element).textContent).toBe('apple pie')
    const again = await result.search!.select(0)
    expect(again.page).toBe(1)
    expect(onNavigate).toHaveBeenCalledTimes(1)
    result.destroy()
  })

  it('honours case and whole-word options and a cleared search', async () => {
    const container = mount()
    const result = await renderDocument({ container, source: book(), type: 'xlsx' })
    expect((await result.search!.search('apple', { caseSensitive: true })).total).toBe(2)
    expect((await result.search!.search('apple', { wholeWord: true })).total).toBe(3)
    expect((await result.search!.search('pie', { wholeWord: true })).total).toBe(1)
    expect((await result.search!.search('  ')).total).toBe(0)
    result.search!.clear()
    expect((await result.search!.select(0)).element).toBeUndefined()
    result.destroy()
  })

  it('a newer search supersedes one still scanning', async () => {
    const rows = Array.from({ length: 20_000 }, (_, r) => [`needle ${r}`])
    const container = mount()
    const result = await renderDocument({ container, source: makeWorkbook([{ name: 'S', rows }, { name: 'T', rows: [['other']] }]), type: 'xlsx' })
    const slow = result.search!.search('needle')
    const fast = await result.search!.search('other')
    expect(fast.total).toBe(1)
    expect((await slow).total).toBe(0) // abandoned
    result.destroy()
  }, 60_000)

  it('caps the total at MAX_SEARCH_MATCHES', async () => {
    expect(MAX_SEARCH_MATCHES).toBe(10_000)
    const rows = Array.from({ length: 3000 }, () => ['hit', 'hit'])
    const container = mount()
    const result = await renderDocument({ container, source: makeWorkbook([{ name: 'A', rows }, { name: 'B', rows }]), type: 'xlsx' })
    const r = await result.search!.search('hit')
    expect(r.total).toBe(MAX_SEARCH_MATCHES)
    expect(r.matches[0]!.page).toBe(1)
    expect(r.matches.at(-1)!.page).toBe(2)
    // A match past the first window is still selectable.
    const sel = await result.search!.select(5000)
    expect(sel.page).toBe(1)
    result.destroy()
  }, 30_000)

  it('keeps highlights for the sheet being shown when switching tabs by hand', async () => {
    const container = mount()
    const result = await renderDocument({ container, source: book(), type: 'xlsx' })
    await result.search!.search('apple')
    await result.goToPage!(2)
    expect(container.querySelector('tbody td')?.textContent).toBe('x')
    await result.search!.select(2)
    expect(container.querySelector('tbody tr[data-row="2"] td')?.textContent).toContain('Apple')
    result.destroy()
  })
})
