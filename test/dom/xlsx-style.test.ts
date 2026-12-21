import { describe, it, expect, vi } from 'vitest'
import * as XLSX from '@e965/xlsx'
import { renderDocument } from '../../src/core/render'
import { createFillResolver, readableTextColor } from '../../src/core/renderers/xlsx/style'
import { makeWorkbook, patchXlsx } from '../helpers/xlsx-fixtures'

function mount(): HTMLDivElement {
  const el = document.createElement('div')
  Object.defineProperty(el, 'clientHeight', { value: 400, configurable: true })
  document.body.appendChild(el)
  return el
}
const cell = (c: HTMLElement, r: number, col: number) =>
  c.querySelector<HTMLTableCellElement>(`tbody tr[data-row="${r}"] td[data-col="${col}"]`)!

/** `#rrggbb` whether the engine keeps the CSSOM value as written (happy-dom) or normalises it to rgb(). */
const hex = (v: string): string => {
  const m = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(v)
  return m ? '#' + m.slice(1).map((n) => Number(n).toString(16).padStart(2, '0')).join('') : v
}

const base = () =>
  makeWorkbook([{ name: 'S', rows: [['dark', 'light', 'theme', 'none', 'tint'], [1, 'text', 2.5, true, 'x']] }])

describe('what SheetJS CE gives us for styles', () => {
  it('attaches only the fill to cell.s; fonts and alignment are not exposed per cell', async () => {
    const bytes = await patchXlsx(base(), {
      fills: ['<patternFill patternType="solid"><fgColor rgb="FF112233"/><bgColor indexed="64"/></patternFill>'],
      xfs: ['fillId="2" applyFill="1"'],
      cellXf: { S: { A1: 1 } },
    })
    const wb = XLSX.read(bytes, { type: 'array', cellStyles: true })
    const a1 = wb.Sheets.S!.A1!
    expect(a1.s).toMatchObject({ patternType: 'solid', fgColor: { rgb: '112233' } })
    expect(Object.keys(a1).sort()).not.toContain('font')
    expect((a1 as any).s.alignment).toBeUndefined()
    expect((a1 as any).XF).toBeUndefined()
  })
})

describe('readableTextColor', () => {
  it('is white on dark fills and near-black on light ones', () => {
    expect(readableTextColor('000000')).toBe('#ffffff')
    expect(readableTextColor('1f4e79')).toBe('#ffffff')
    expect(readableTextColor('ffff00')).toBe('#1d1d1f')
    expect(readableTextColor('ffffff')).toBe('#1d1d1f')
  })
})

describe('createFillResolver', () => {
  const themes = { themeElements: { clrScheme: [{ rgb: 'FFFFFF' }, { rgb: '000000' }] } }
  it('resolves theme 0 (which CE leaves bare) with its tint, and skips non-solid fills', () => {
    const fill = createFillResolver(themes)
    expect(fill({ patternType: 'solid', fgColor: { theme: 0, tint: -0.25 } })?.bg).toBe('#bfbfbf')
    expect(fill({ patternType: 'solid', fgColor: { theme: 0 } })?.bg).toBe('#ffffff')
    expect(fill({ patternType: 'solid', fgColor: { rgb: 'FF0000' } })).toMatchObject({ bg: '#ff0000', color: '#1d1d1f' })
    expect(fill({ patternType: 'none' })).toBeUndefined()
    expect(fill({ patternType: 'solid', fgColor: {} })).toBeUndefined()
    expect(fill({ patternType: 'solid', fgColor: { rgb: 'not-a-colour' } })).toBeUndefined()
    expect(fill(undefined)).toBeUndefined()
  })
})

describe('xlsx: cell formatting', () => {
  it('paints fills through the CSSOM with a readable text colour, never as style strings in markup', async () => {
    const bytes = await patchXlsx(base(), {
      fills: [
        '<patternFill patternType="solid"><fgColor rgb="FF112233"/></patternFill>',
        '<patternFill patternType="solid"><fgColor rgb="FFFFFF00"/></patternFill>',
        '<patternFill patternType="solid"><fgColor theme="4"/></patternFill>',
      ],
      xfs: ['fillId="2"', 'fillId="3"', 'fillId="4"'],
      cellXf: { S: { A1: 1, B1: 2, C1: 3 } },
    })
    const container = mount()
    const result = await renderDocument({ container, source: bytes, type: 'xlsx' })
    const dark = cell(container, 0, 0)
    expect(hex(dark.style.backgroundColor)).toBe('#112233')
    expect(hex(dark.style.color)).toBe('#ffffff')
    const light = cell(container, 0, 1)
    expect(hex(light.style.backgroundColor)).toBe('#ffff00')
    expect(hex(light.style.color)).toBe('#1d1d1f')
    expect(hex(cell(container, 0, 2).style.backgroundColor)).toBe('#4f81bd') // theme accent 1
    expect(cell(container, 0, 3).style.backgroundColor).toBe('') // unfilled cell
    result.destroy()
  })

  it('right-aligns numbers, leaves text left and centres booleans', async () => {
    const container = mount()
    const result = await renderDocument({ container, source: base(), type: 'xlsx' })
    expect(cell(container, 1, 0).classList.contains('odv-num')).toBe(true) // 1
    expect(cell(container, 1, 2).classList.contains('odv-num')).toBe(true) // 2.5
    expect(cell(container, 1, 1).classList.contains('odv-num')).toBe(false) // text
    expect(cell(container, 1, 3).classList.contains('odv-ctr')).toBe(true) // TRUE
    result.destroy()
  })

  it('keeps the fill on blank cells and the print output plain', async () => {
    const bytes = await patchXlsx(makeWorkbook([{ name: 'S', rows: [['a', 'b']] }]), {
      fills: ['<patternFill patternType="solid"><fgColor rgb="FFFF0000"/></patternFill>'],
      xfs: ['fillId="2"'],
      cellXf: { S: { A1: 1 } },
    })
    const container = mount()
    const result = await renderDocument({ container, source: bytes, type: 'xlsx' })
    expect(hex(cell(container, 0, 0).style.backgroundColor)).toBe('#ff0000')
    expect(result.getPrintHtml!()).not.toContain('style=')
    result.destroy()
  })

  // Wall-clock bounds flake on a busy machine, so this compares a 100k-row sheet against a 10k-row one measured
  // in the same test: opening should scale about linearly (10x) and a window render should not depend on the
  // row count at all. A quadratic open (~100x) or a render that walks every row (~10x) trips the ratios.
  async function timeBigSheet(n: number) {
    const rows = Array.from({ length: n }, (_, r) => [`row ${r}`, r, r * 2])
    const plain = makeWorkbook([{ name: 'Big', rows }])
    const bytes = await patchXlsx(plain, {
      fills: ['<patternFill patternType="solid"><fgColor rgb="FF99CCFF"/></patternFill>'],
      xfs: ['fillId="2"'],
      cellXf: { Big: Object.fromEntries(Array.from({ length: n }, (_, r) => [`A${r + 1}`, 1])) },
    })
    const container = mount()
    const t0 = performance.now()
    const result = await renderDocument({ container, source: bytes, type: 'xlsx' })
    const opened = performance.now() - t0
    const scroller = container.querySelector<HTMLElement>('.odv-table')!
    const t1 = performance.now()
    for (let i = 1; i <= 30; i++) {
      Object.defineProperty(scroller, 'scrollTop', { value: i * 28 * (n / 33), configurable: true })
      scroller.dispatchEvent(new Event('scroll'))
      await new Promise((r) => requestAnimationFrame(() => r(null)))
    }
    const scrolled = performance.now() - t1
    // Rows far down arrive from the engine a moment after the scroll jumped there (blank until then).
    await vi.waitFor(() => expect(container.querySelector<HTMLElement>('tbody tr[data-row] td[data-col="0"]')!.style.backgroundColor).not.toBe(''), { timeout: 30_000 }) // styled
    result.destroy()
    return { opened, scrolled }
  }

  it('stays fast on 100k rows: building the sheet and rendering windows', async () => {
    const small = await timeBigSheet(10_000)
    const big = await timeBigSheet(100_000)
    const openRatio = big.opened / small.opened
    const scrollRatio = big.scrolled / Math.max(small.scrolled, 50)
    console.log(`[perf] open 10k/100k styled rows: ${small.opened.toFixed(0)}/${big.opened.toFixed(0)} ms (x${openRatio.toFixed(1)}); 30 window renders: ${small.scrolled.toFixed(0)}/${big.scrolled.toFixed(0)} ms (x${scrollRatio.toFixed(1)})`)
    expect(openRatio).toBeLessThan(40) // linear is ~10, quadratic ~100
    expect(scrollRatio).toBeLessThan(6) // windowed rendering is ~1, walking every row ~10
  }, 120_000)
})
