/**
 * Excel font styles and wrap text in a real engine: computed styles, a fixed row height with
 * wrapped text, readable colours in the dark theme (also when the theme flips at run time),
 * search in styled cells, and the cost of reading the styles of a 100k x 10 sheet.
 */
import { describe, it, expect, afterEach } from 'vitest'
import JSZip from 'jszip'
import { renderDocument } from '../../src/core'
import type { RenderResult } from '../../src/core'
import { contrastRatio } from '../../src/core/renderers/xlsx/style'
import { scanCellXfs } from '../../src/core/renderers/xlsx/cellstyle'
import { makeWorkbook, patchXlsx } from '../helpers/xlsx-fixtures'

let result: RenderResult | undefined
let box: HTMLDivElement | undefined
afterEach(() => {
  result?.destroy()
  result = undefined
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
const td = (r: number, c: number) => box!.querySelector<HTMLElement>(`tbody tr[data-row="${r}"] td[data-col="${c}"]`)!
const style = (el: Element) => getComputedStyle(el)
const channels = (css: string): number[] => (/rgb\((\d+), (\d+), (\d+)\)/.exec(css) ?? []).slice(1).map(Number)
const hexOf = (css: string): string => '#' + channels(css).map((n) => n.toString(16).padStart(2, '0')).join('')
const rgb = (hex: string): string => `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ')})`

const FONTS = [
  '<b/><sz val="11"/>', // 1
  '<i/><sz val="11"/>', // 2
  '<u/><sz val="11"/>', // 3
  '<u val="double"/><strike/><sz val="11"/>', // 4
  '<sz val="11"/><color rgb="FFC00000"/>', // 5 dark red
  '<sz val="11"/><color rgb="FFFFFFFF"/>', // 6 white
  '<sz val="11"/><color rgb="FF333333"/>', // 7 dark grey
  '<sz val="11"/><color theme="1"/>', // 8 the default black
  '<b/><sz val="15.6"/>', // 9 130 % of the workbook's 12 pt default font
  '<sz val="11"/><color rgb="FFFFC000"/>', // 10 amber
  '<sz val="11"/><color rgb="FF375623"/>', // 11 dark green
]
const XFS = [
  'fontId="1" applyFont="1"', // 1 bold
  'fontId="2" applyFont="1"', // 2 italic
  'fontId="3" applyFont="1"', // 3 underline
  'fontId="4" applyFont="1"', // 4 double underline + strike
  'fontId="5" applyFont="1"', // 5 dark red
  'fontId="6" applyFont="1"', // 6 white
  'fontId="7" applyFont="1"', // 7 dark grey
  'fontId="8" applyFont="1"', // 8 default black
  'fontId="9" applyFont="1"', // 9 large
  '<xf fontId="0"><alignment wrapText="1" vertical="top"/></xf>', // 10 wrap
  '<xf fontId="0"><alignment horizontal="left"/></xf>', // 11
  '<xf fontId="0"><alignment horizontal="center"/></xf>', // 12
  '<xf fontId="0"><alignment horizontal="left" indent="2"/></xf>', // 13
  '<xf fontId="9" applyFont="1"><alignment wrapText="1"/></xf>', // 14 wrap + large
  'fontId="10" applyFont="1"', // 15 amber
  'fontId="11" applyFont="1"', // 16 dark green
]

describe('font styles in Chrome', () => {
  it('computes bold, italic, underline, double underline + strike, colour, size and alignment', async () => {
    const long = 'a very long line of text that has to wrap onto several lines because the column is narrow '.repeat(3)
    const bytes = await patchXlsx(
      makeWorkbook([{ name: 'S', rows: [['bold', 'italic', 'under', 'double', 'red', 'big', long, 12, 'plain', 'centred', 'indent', long], ['x']], colWidths: Array(12).fill(120) }]),
      {
        fonts: FONTS,
        xfs: XFS,
        cellXf: { S: { A1: 1, B1: 2, C1: 3, D1: 4, E1: 5, F1: 9, G1: 10, H1: 11, J1: 12, K1: 13, L1: 14 } },
      },
    )
    mount()
    result = await renderDocument({ container: box!, source: bytes, type: 'xlsx' })
    await frame()
    expect(style(td(0, 0)).fontWeight).toBe('700')
    expect(style(td(0, 1)).fontStyle).toBe('italic')
    expect(style(td(0, 2)).textDecorationLine).toBe('underline')
    expect(style(td(0, 3)).textDecorationLine).toBe('underline line-through')
    expect(style(td(0, 3)).textDecorationStyle).toBe('double')
    expect(style(td(0, 4)).color).toBe(rgb('#c00000'))
    expect(parseFloat(style(td(0, 5)).fontSize)).toBeCloseTo(13 * 1.3, 1)
    expect(style(td(0, 7)).textAlign).toBe('left') // a number, left-aligned by the file
    expect(style(td(0, 9)).textAlign).toBe('center')
    expect(parseFloat(style(td(0, 10)).paddingLeft)).toBe(28)
    expect(style(td(0, 8)).fontWeight).toBe('400') // untouched cells are untouched
    // Wrapped text: the row keeps its height, the text is clipped at two lines with an ellipsis box.
    const row0 = td(0, 6).parentElement!
    const row1 = td(1, 0).parentElement!
    expect(row0.getBoundingClientRect().height).toBeCloseTo(28, 0)
    expect(row1.getBoundingClientRect().height).toBeCloseTo(28, 0)
    const wrap = td(0, 6).querySelector<HTMLElement>('.odv-wrap')!
    expect(style(wrap).whiteSpace).toBe('normal')
    expect(wrap.scrollHeight).toBeGreaterThan(wrap.clientHeight) // more text than shows
    expect(wrap.clientHeight).toBeLessThanOrEqual(27)
    expect(wrap.clientHeight).toBeGreaterThan(20) // two lines
    // Wrapped and large: not enlarged, row still 28.
    expect(parseFloat(style(td(0, 11)).fontSize)).toBeCloseTo(13, 1)
    expect(td(0, 11).parentElement!.getBoundingClientRect().height).toBeCloseTo(28, 0)
    // Large text alone keeps the row height too.
    expect(td(0, 5).getBoundingClientRect().height).toBeCloseTo(28, 0)
  })

  it('keeps virtual scrolling honest when many cells are styled and wrapped', async () => {
    const long = 'wrapping text '.repeat(20)
    const rows = Array.from({ length: 3000 }, (_, r) => [long, `r${r}`, r])
    const cellXf: Record<string, number> = {}
    for (let r = 1; r <= 3000; r++) {
      cellXf[`A${r}`] = 10
      cellXf[`B${r}`] = r % 2 ? 1 : 9
    }
    const bytes = await patchXlsx(makeWorkbook([{ name: 'S', rows, colWidths: [150, 100, 80] }]), { fonts: FONTS, xfs: XFS, cellXf: { S: cellXf } })
    mount()
    result = await renderDocument({ container: box!, source: bytes, type: 'xlsx' })
    const sc = box!.querySelector<HTMLElement>('.odv-table')!
    sc.scrollTop = 28 * 2000
    await frame()
    await frame()
    const tr = box!.querySelector<HTMLElement>('tbody tr[data-row="2005"]')!
    expect(tr).not.toBeNull()
    expect(tr.getBoundingClientRect().height).toBeCloseTo(28, 0)
    // The row sits where the fixed height says it does: 2005 rows * 28 px below the header.
    const tableTop = sc.getBoundingClientRect().top
    expect(tr.getBoundingClientRect().top - tableTop + sc.scrollTop - 28).toBeCloseTo(2005 * 28, 0)
  })

  it('finds text in wrapped cells and highlights it', async () => {
    const bytes = await patchXlsx(makeWorkbook([{ name: 'S', rows: [['hello wrapped needle world']] }]), { fonts: FONTS, xfs: XFS, cellXf: { S: { A1: 10 } } })
    mount()
    result = await renderDocument({ container: box!, source: bytes, type: 'xlsx' })
    const found = await result.search!.search('needle')
    expect(found.total).toBe(1)
    const sel = await result.search!.select(0)
    expect((sel.element as HTMLElement).tagName).toBe('TD')
    const highlights = (CSS as any).highlights as Map<string, { size: number }> | undefined
    if (highlights) expect(highlights.get('odv-search')?.size).toBeGreaterThan(0)
    else expect(box!.querySelector('mark')).not.toBeNull()
  })
})

describe('font colours stay readable in both themes', () => {
  async function render(theme: 'light' | 'dark') {
    const bytes = await patchXlsx(makeWorkbook([{ name: 'S', rows: [['red', 'white', 'grey', 'default', 'amber', 'plain', 'green']] }]), {
      fills: ['<patternFill patternType="solid"><fgColor rgb="FF112233"/></patternFill>'],
      fonts: FONTS,
      xfs: XFS,
      cellXf: { S: { A1: 5, B1: 6, C1: 7, D1: 8, E1: 15, G1: 16 } },
    })
    mount()
    result = await renderDocument({ container: box!, source: bytes, type: 'xlsx', theme })
    await frame()
  }

  it('light theme: dark colours are kept; white and greys fall back to the theme text colour; amber is darkened, still amber', async () => {
    await render('light')
    const fg = style(td(0, 5)).color // the unstyled cell is the theme's text colour
    expect(style(td(0, 0)).color).toBe(rgb('#c00000'))
    expect(style(td(0, 1)).color).toBe(fg) // white on white: no hue to keep, automatic
    expect(style(td(0, 2)).color).toBe(rgb('#333333'))
    expect(style(td(0, 3)).color).toBe(fg) // Excel's default black: theme-coloured
    expect(td(0, 3).style.color).toBe('')
    const [r, g, b] = channels(style(td(0, 4)).color) as [number, number, number]
    expect(contrastRatio(hexOf(style(td(0, 4)).color), '#ffffff')).toBeGreaterThanOrEqual(4.5)
    expect(r).toBeGreaterThan(g)
    expect(g).toBeGreaterThan(b) // still amber
  })

  it('dark theme: red and green keep their hue (lightened to 4.5:1), white is kept, greys and the default black use the theme colour', async () => {
    await render('dark')
    const fg = style(td(0, 5)).color
    expect(fg).toBe(rgb('#e6e6ea'))
    expect(style(td(0, 1)).color).toBe(rgb('#ffffff'))
    expect(style(td(0, 2)).color).toBe(fg) // #333 on #1e1e23: achromatic, automatic
    expect(style(td(0, 3)).color).toBe(fg) // default black stays theme-coloured
    const red = channels(style(td(0, 0)).color) as [number, number, number]
    expect(style(td(0, 0)).color).not.toBe(rgb('#c00000'))
    expect(red[0]).toBeGreaterThan(red[1]! * 1.5) // still red: negatives keep their meaning
    expect(red[0]).toBeGreaterThan(red[2]! * 1.5)
    expect(contrastRatio(hexOf(style(td(0, 0)).color), '#1e1e23')).toBeGreaterThanOrEqual(4.5)
    const green = channels(style(td(0, 6)).color) as [number, number, number]
    expect(green[1]).toBeGreaterThan(green[0]!)
    expect(green[1]).toBeGreaterThan(green[2]!)
    expect(contrastRatio(hexOf(style(td(0, 6)).color), '#1e1e23')).toBeGreaterThanOrEqual(4.5)
    expect(style(td(0, 4)).color).toBe(rgb('#ffc000')) // amber is fine on dark
  })

  it('follows the theme when it flips at run time', async () => {
    await render('light')
    expect(style(td(0, 2)).color).toBe(rgb('#333333'))
    box!.setAttribute('data-odv-theme', 'dark')
    for (let i = 0; i < 20 && style(td(0, 2)).color === rgb('#333333'); i++) await frame()
    expect(style(td(0, 2)).color).toBe(rgb('#e6e6ea'))
    expect(style(td(0, 1)).color).toBe(rgb('#ffffff'))
    box!.setAttribute('data-odv-theme', 'light')
    for (let i = 0; i < 20 && style(td(0, 2)).color !== rgb('#333333'); i++) await frame()
    expect(style(td(0, 2)).color).toBe(rgb('#333333'))
  })

  it('a fill keeps its own readable colour: explicit colours are checked against the fill, not the theme', async () => {
    await render('dark')
    // Same fill (#112233) behind amber and white would be fine; this checks dark-on-dark falls back to white-ish.
    const bytes = await patchXlsx(makeWorkbook([{ name: 'S', rows: [['a', 'b']] }]), {
      fills: ['<patternFill patternType="solid"><fgColor rgb="FF112233"/></patternFill>'],
      fonts: FONTS,
      xfs: ['fontId="7" fillId="2" applyFont="1"', 'fontId="10" fillId="2" applyFont="1"'],
      cellXf: { S: { A1: 1, B1: 2 } },
    })
    result?.destroy()
    box?.remove()
    mount()
    result = await renderDocument({ container: box!, source: bytes, type: 'xlsx', theme: 'dark' })
    await frame()
    expect(style(td(0, 0)).color).toBe(rgb('#ffffff')) // #333 on #112233: automatic
    expect(style(td(0, 1)).color).toBe(rgb('#ffc000'))
  })
})

describe('print: styles in the printed table', () => {
  it('renders bold, colour and alignment in a real print-styled document', async () => {
    const bytes = await patchXlsx(makeWorkbook([{ name: 'S', rows: [['bold', 'red', 'right']] }]), {
      fonts: FONTS,
      xfs: [...XFS, '<xf fontId="0"><alignment horizontal="right"/></xf>'],
      cellXf: { S: { A1: 1, B1: 5, C1: XFS.length + 1 } },
    })
    mount()
    result = await renderDocument({ container: box!, source: bytes, type: 'xlsx' })
    const { PRINT_TABLE_CSS } = await import('../../src/core/table/print')
    const frameEl = document.createElement('iframe')
    document.body.appendChild(frameEl)
    const doc = frameEl.contentDocument!
    doc.open()
    doc.write(`<!doctype html><style>${PRINT_TABLE_CSS}</style>${result.getPrintHtml!()}`)
    doc.close()
    const tds = doc.querySelectorAll('td')
    expect(doc.defaultView!.getComputedStyle(tds[0]!).fontWeight).toBe('700')
    expect(doc.defaultView!.getComputedStyle(tds[1]!).color).toBe(rgb('#c00000'))
    expect(doc.defaultView!.getComputedStyle(tds[2]!).textAlign).toBe('right')
    frameEl.remove()
  })
})

describe('performance: styles of a 100k x 10 sheet', () => {
  const ROWS = 100_000
  const COLS = 10
  const letters = 'ABCDEFGHIJ'

  function sheetData(styled: boolean): string {
    const parts: string[] = ['<sheetData>']
    for (let r = 1; r <= ROWS; r++) {
      let row = `<row r="${r}">`
      for (let c = 0; c < COLS; c++) {
        // Every cell carries a style; half of them show a font style, the rest only a number format.
        const s = styled ? ` s="${1 + ((r + c) % 4)}"` : ''
        row += `<c r="${letters[c]}${r}"${s}><v>${r * 10 + c}</v></c>`
      }
      parts.push(row + '</row>')
    }
    parts.push('</sheetData>')
    return parts.join('')
  }
  async function workbook(styled: boolean): Promise<Uint8Array> {
    const small = makeWorkbook([{ name: 'Big', rows: [['x']] }])
    const bytes = await patchXlsx(small, {
      fonts: FONTS,
      // xf 1: bold, xf 2: red, xf 3: only a number format (shows nothing), xf 4: wrap + italic
      xfs: ['fontId="1" applyFont="1"', 'fontId="5" applyFont="1"', 'numFmtId="4"', '<xf fontId="2" applyFont="1"><alignment wrapText="1"/></xf>'],
      sheetData: { Big: sheetData(styled) },
    })
    const zip = await JSZip.loadAsync(bytes)
    const path = 'xl/worksheets/sheet1.xml'
    zip.file(path, (await zip.file(path)!.async('string')).replace(/<dimension ref="[^"]*"\/>/, `<dimension ref="A1:J${ROWS}"/>`))
    return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' })
  }

  it('reads them lazily with one scan and keeps about ten bytes per styled cell', async () => {
    const styledBytes = await workbook(true)
    const plainBytes = await workbook(false)
    const heap = (): number => (performance as any).memory?.usedJSHeapSize ?? 0

    // The scan on its own, over the inflated sheet XML.
    const xml = new TextEncoder().encode(
      await (await JSZip.loadAsync(styledBytes)).file('xl/worksheets/sheet1.xml')!.async('string'),
    )
    const t0 = performance.now()
    const map = scanCellXfs(xml, { xfCount: 5, endRow: ROWS, keep: (xf) => xf !== 3 })
    const scan = performance.now() - t0
    expect(map.count).toBe(750_000) // xfs 1, 2 and 4 of every four cells
    expect(map.get(ROWS - 1, 9)).toBeGreaterThan(0)

    // The whole open, with and without styles (the difference is the lazy scan plus drawing the styled cells).
    mount(600, 900)
    const h0 = heap()
    const o0 = performance.now()
    result = await renderDocument({ container: box!, source: plainBytes, type: 'xlsx' })
    const plainOpen = performance.now() - o0
    const hPlain = heap() - h0
    result.destroy()
    box!.remove()
    mount(600, 900)
    const h1 = heap()
    const o1 = performance.now()
    result = await renderDocument({ container: box!, source: styledBytes, type: 'xlsx' })
    const styledOpen = performance.now() - o1
    const hStyled = heap() - h1
    await frame()
    expect(box!.querySelector('td.odv-b')).not.toBeNull()
    expect(box!.querySelector('td.odv-i .odv-wrap')).not.toBeNull()

    // Scrolling through styled rows.
    const sc = box!.querySelector<HTMLElement>('.odv-table')!
    const s0 = performance.now()
    for (let i = 1; i <= 40; i++) {
      sc.scrollTop = i * 28 * 2400
      await frame()
    }
    const perScroll = (performance.now() - s0) / 40
    const mb = (n: number) => (n / 1048576).toFixed(1)
    console.log(
      `[perf] ${ROWS}x${COLS} sheet, sheet XML ${mb(xml.length)} MB: scan ${scan.toFixed(0)} ms -> ${map.count} cells held in ${mb(map.bytes)} MB; ` +
        `open without styles ${plainOpen.toFixed(0)} ms, with styles ${styledOpen.toFixed(0)} ms (+${(styledOpen - plainOpen).toFixed(0)} ms); ` +
        `JS heap growth during open ${mb(hPlain)} MB plain / ${mb(hStyled)} MB styled; scroll+render ${perScroll.toFixed(1)} ms per frame-pair`,
    )
    expect(scan).toBeLessThan(2000)
    expect(map.bytes).toBeLessThanOrEqual(map.count * 10 + 20)
    expect(perScroll).toBeLessThan(150)
  }, 240_000)
})
