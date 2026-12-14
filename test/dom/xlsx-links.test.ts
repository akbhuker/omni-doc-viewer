import { describe, it, expect, vi } from 'vitest'
import { renderDocument } from '../../src/core/render'
import { externalHref, parseInternalRef } from '../../src/core/renderers/xlsx/links'
import { makeWorkbook } from '../helpers/xlsx-fixtures'

function mount(): HTMLDivElement {
  const el = document.createElement('div')
  Object.defineProperty(el, 'clientHeight', { value: 400, configurable: true })
  document.body.appendChild(el)
  return el
}
const cell = (c: HTMLElement, r: number, col: number) =>
  c.querySelector<HTMLTableCellElement>(`tbody tr[data-row="${r}"] td[data-col="${col}"]`)!

describe('link targets', () => {
  it('links only http, https and mailto', () => {
    expect(externalHref('https://example.com/a?b=1')).toBe('https://example.com/a?b=1')
    expect(externalHref(' HTTP://example.com')).toBe('HTTP://example.com')
    expect(externalHref('mailto:a@b.co')).toBe('mailto:a@b.co')
    for (const bad of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,x', 'file:///etc/passwd', 'ftp://x', 'report.xlsx', '//evil.test', 'vbscript:x', ' java\tscript:x'])
      expect(externalHref(bad), bad).toBeUndefined()
  })

  it('parses internal references', () => {
    expect(parseInternalRef('#Sheet2!B3')).toEqual({ sheet: 'Sheet2', col: 1, row: 2 })
    expect(parseInternalRef('Sheet2!B3')).toEqual({ sheet: 'Sheet2', col: 1, row: 2 })
    expect(parseInternalRef("#'My ''Q1'' Sheet'!$AA$10:C12")).toEqual({ sheet: "My 'Q1' Sheet", col: 26, row: 9 })
    expect(parseInternalRef('#C4')).toEqual({ col: 2, row: 3 })
    expect(parseInternalRef('#Summary')).toEqual({ sheet: 'Summary' })
    expect(parseInternalRef('C4')).toBeUndefined() // no '#': a file name
    expect(parseInternalRef('notes.xlsx')).toBeUndefined()
    expect(parseInternalRef('https://x.test')).toBeUndefined()
  })
})

describe('xlsx: hyperlinks', () => {
  const bytes = () =>
    makeWorkbook([
      {
        name: 'Index',
        rows: [['web', 'mail', 'script', 'file', 'inner', 'quoted', 'missing', 'plain']],
        links: {
          A1: 'https://example.com/path?q=1',
          B1: 'mailto:me@example.com',
          C1: 'javascript:alert(1)',
          D1: 'report.xlsx',
          E1: '#Data!B3',
          F1: "Other Sheet!A2",
          G1: '#Nowhere!A1',
        },
      },
      { name: 'Data', rows: [['a', 'b'], ['c', 'd'], ['e', 'target']] },
      { name: 'Other Sheet', rows: [['x'], ['y']] },
    ])

  it('renders web and mail links as safe anchors; everything else stays text', async () => {
    const container = mount()
    const result = await renderDocument({ container, source: bytes(), type: 'xlsx' })
    const web = cell(container, 0, 0).querySelector('a')!
    expect(web.getAttribute('href')).toBe('https://example.com/path?q=1')
    expect(web.target).toBe('_blank')
    expect(web.rel).toBe('noopener noreferrer')
    expect(web.textContent).toBe('web')
    expect(cell(container, 0, 1).querySelector('a')?.getAttribute('href')).toBe('mailto:me@example.com')
    for (const col of [2, 3, 6, 7]) expect(cell(container, 0, col).querySelector('a'), `col ${col}`).toBeNull()
    expect(cell(container, 0, 2).textContent).toBe('script')
    result.destroy()
  })

  it('follows an internal link: switches sheet, tells the viewer, selects the cell', async () => {
    const container = mount()
    const onNavigate = vi.fn()
    const result = await renderDocument({ container, source: bytes(), type: 'xlsx', onNavigate })
    const link = cell(container, 0, 4).querySelector<HTMLAnchorElement>('a')!
    expect(link.hasAttribute('href')).toBe(false)
    expect(link.getAttribute('role')).toBe('link')
    link.click()
    await vi.waitFor(() => expect(container.querySelector('.odv-table td.odv-active')?.textContent).toBe('target'), { timeout: 15_000 }) // the sheet and its position come from the engine
    expect(container.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe('Data')
    expect(onNavigate).toHaveBeenCalledWith(2)
    const sel = container.querySelector('.odv-table td.odv-active')!
    expect(sel.textContent).toBe('target')
    expect(sel.getAttribute('aria-selected')).toBe('true')

    // Back to the index and follow the quoted sheet name form.
    ;(container.querySelectorAll('[role="tab"]')[0] as HTMLElement).click()
    await vi.waitFor(() => expect(container.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe('Index'), { timeout: 15_000 })
    cell(container, 0, 5).querySelector<HTMLAnchorElement>('a')!.click()
    await vi.waitFor(() => expect(container.querySelector('.odv-table td.odv-active')?.textContent).toBe('y'), { timeout: 15_000 })
    expect(container.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe('Other Sheet')
    result.destroy()
  })

  it('finds text inside a linked cell', async () => {
    const container = mount()
    const result = await renderDocument({ container, source: bytes(), type: 'xlsx' })
    const r = await result.search!.search('web')
    expect(r.total).toBe(1)
    const sel = await result.search!.select(0)
    expect((sel.element as Element).textContent).toBe('web')
    result.destroy()
  })
})
