import { describe, it, expect } from 'vitest'
import { renderDocument } from '../../src/core/render'
import { makeWorkbook } from '../helpers/xlsx-fixtures'

function mount(): HTMLDivElement {
  const el = document.createElement('div')
  Object.defineProperty(el, 'clientHeight', { value: 400, configurable: true })
  document.body.appendChild(el)
  return el
}

const key = (el: Element, k: string) => {
  const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })
  el.dispatchEvent(e)
  return e
}

describe('xlsx renderer: accessibility', () => {
  it('is a labelled grid with row and column counts and row indexes', async () => {
    const container = mount()
    const r = await renderDocument({ container, source: makeWorkbook([{ name: 'Data', rows: [['h1', 'h2'], [1, 2], [3, 4]] }]), type: 'xlsx' })
    const grid = container.querySelector('[role="grid"]')!
    expect(grid.getAttribute('aria-label')).toBe('Data')
    expect(grid.getAttribute('aria-colcount')).toBe('2')
    expect(Number(grid.getAttribute('aria-rowcount'))).toBeGreaterThanOrEqual(3)
    expect(container.querySelector('tbody tr[data-row]')!.getAttribute('aria-rowindex')).toBeTruthy()
    r.destroy()
  })

  it('makes the sheet tabs a roving-tabindex tablist that labels the tab panel', async () => {
    const container = mount()
    const r = await renderDocument({
      container,
      source: makeWorkbook([{ name: 'One', rows: [['a']] }, { name: 'Two', rows: [['b']] }, { name: 'Three', rows: [['c']] }]),
      type: 'xlsx',
    })
    const tabs = Array.from(container.querySelectorAll<HTMLElement>('[role="tab"]'))
    const panel = container.querySelector<HTMLElement>('[role="tabpanel"]')!
    expect(tabs.map((t) => t.tabIndex)).toEqual([0, -1, -1])
    expect(tabs.every((t) => t.getAttribute('aria-controls') === panel.id)).toBe(true)
    expect(panel.getAttribute('aria-labelledby')).toBe(tabs[0]!.id)

    tabs[0]!.focus()
    expect(key(tabs[0]!, 'ArrowRight').defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(tabs[1])
    expect(tabs.map((t) => t.tabIndex)).toEqual([-1, 0, -1])
    key(tabs[1]!, 'End')
    expect(document.activeElement).toBe(tabs[2])
    key(tabs[2]!, 'ArrowRight') // wraps
    expect(document.activeElement).toBe(tabs[0])
    key(tabs[0]!, 'ArrowLeft')
    expect(document.activeElement).toBe(tabs[2])
    // Moving focus does not switch sheet; activating does.
    expect(tabs.map((t) => t.getAttribute('aria-selected'))).toEqual(['true', 'false', 'false'])
    tabs[2]!.click()
    await new Promise((res) => setTimeout(res, 50))
    expect(tabs.map((t) => t.getAttribute('aria-selected'))).toEqual(['false', 'false', 'true'])
    expect(tabs.map((t) => t.tabIndex)).toEqual([-1, -1, 0])
    expect(panel.getAttribute('aria-labelledby')).toBe(tabs[2]!.id)
    r.destroy()
  })

  it('gives each workbook on the page its own ids', async () => {
    const a = mount()
    const b = mount()
    const book = makeWorkbook([{ name: 'S', rows: [['x']] }])
    const ra = await renderDocument({ container: a, source: book, type: 'xlsx' })
    const rb = await renderDocument({ container: b, source: book, type: 'xlsx' })
    expect(a.querySelector('[role="tab"]')!.id).not.toBe(b.querySelector('[role="tab"]')!.id)
    ra.destroy()
    rb.destroy()
  })
})
