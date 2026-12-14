import { describe, it, expect } from 'vitest'
import * as XLSX from '@e965/xlsx'
import { renderDocument } from '../../src/core/render'
import { createCellStyles, createPresenter, type XfStyle } from '../../src/core/renderers/xlsx/cellstyle'
import { parseComputedColor } from '../../src/core/renderers/xlsx/surface'
import { makeWorkbook, patchXlsx } from '../helpers/xlsx-fixtures'

function mount(): HTMLDivElement {
  const el = document.createElement('div')
  Object.defineProperty(el, 'clientHeight', { value: 400, configurable: true })
  document.body.appendChild(el)
  return el
}
const cell = (c: HTMLElement, r: number, col: number) => c.querySelector<HTMLTableCellElement>(`tbody tr[data-row="${r}"] td[data-col="${col}"]`)!
const hex = (v: string): string => {
  const m = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(v)
  return m ? '#' + m.slice(1).map((n) => Number(n).toString(16).padStart(2, '0')).join('') : v
}
const copyOf = (el: Element): Record<string, string> => {
  const data: Record<string, string> = {}
  const e = new Event('copy', { bubbles: true, cancelable: true })
  Object.defineProperty(e, 'clipboardData', { value: { setData: (t: string, v: string) => (data[t] = v) } })
  el.dispatchEvent(e)
  return data
}

const FONTS = [
  '<b/><sz val="12"/>', // 1 bold
  '<i/><u/><sz val="12"/>', // 2 italic + underline
  '<u val="double"/><strike/><sz val="12"/>', // 3 double underline + strike
  '<sz val="12"/><color rgb="FFC00000"/>', // 4 dark red
  '<sz val="12"/><color rgb="FFFFFFFF"/>', // 5 white
  '<sz val="12"/><color rgb="FFFFC000"/>', // 6 amber
  '<sz val="12"/><color rgb="FF333333"/>', // 7 dark grey
  '<b/><sz val="15"/>', // 8 larger
]
const FILLS = [
  '<patternFill patternType="solid"><fgColor rgb="FF112233"/></patternFill>', // 2 dark
  '<patternFill patternType="solid"><fgColor rgb="FFFFFF00"/></patternFill>', // 3 yellow
]

describe('xlsx: font styles', () => {
  it('shows bold, italic, underline, strike-through, colour and size through classes and the CSSOM', async () => {
    const bytes = await patchXlsx(makeWorkbook([{ name: 'S', rows: [['bold', 'iu', 'dstrike', 'red', 'big', 'plain']] }]), {
      fonts: FONTS,
      xfs: ['fontId="1" applyFont="1"', 'fontId="2" applyFont="1"', 'fontId="3" applyFont="1"', 'fontId="4" applyFont="1"', 'fontId="8" applyFont="1"'],
      cellXf: { S: { A1: 1, B1: 2, C1: 3, D1: 4, E1: 5 } },
    })
    const container = mount()
    const result = await renderDocument({ container, source: bytes, type: 'xlsx' })
    expect(cell(container, 0, 0).className).toBe('odv-b')
    expect(cell(container, 0, 1).classList.contains('odv-i')).toBe(true)
    expect(cell(container, 0, 1).classList.contains('odv-u')).toBe(true)
    expect(cell(container, 0, 2).classList.contains('odv-uu')).toBe(true)
    expect(cell(container, 0, 2).classList.contains('odv-s')).toBe(true)
    expect(hex(cell(container, 0, 3).style.color)).toBe('#c00000')
    expect(cell(container, 0, 4).style.fontSize).toBe('125%') // 15 pt against a 12 pt default
    expect(cell(container, 0, 4).classList.contains('odv-b')).toBe(true)
    expect(cell(container, 0, 5).className).toBe('') // untouched
    expect(cell(container, 0, 5).style.color).toBe('')
    result.destroy()
  })

  it('keeps an explicit font colour only when it is readable on the cell: fill first, else the surface', async () => {
    const bytes = await patchXlsx(makeWorkbook([{ name: 'S', rows: [['a', 'b', 'c', 'd', 'e', 'f']] }]), {
      fills: FILLS,
      fonts: FONTS,
      xfs: [
        'fontId="6" fillId="2"', // amber on dark: kept
        'fontId="7" fillId="2"', // dark grey on dark: automatic (white)
        'fontId="5" fillId="3"', // white on yellow: automatic (near-black)
        'fontId="5"', // white on the (light) surface: automatic = inherited theme text colour
        'fontId="4"', // dark red on the surface: kept
        'fontId="1" fillId="2"', // no colour: the fill's readable colour, as before
      ],
      cellXf: { S: { A1: 1, B1: 2, C1: 3, D1: 4, E1: 5, F1: 6 } },
    })
    const container = mount()
    const result = await renderDocument({ container, source: bytes, type: 'xlsx' })
    expect(hex(cell(container, 0, 0).style.color)).toBe('#ffc000')
    expect(hex(cell(container, 0, 1).style.color)).toBe('#ffffff')
    expect(hex(cell(container, 0, 2).style.color)).toBe('#1d1d1f')
    expect(cell(container, 0, 3).style.color).toBe('')
    expect(hex(cell(container, 0, 4).style.color)).toBe('#c00000')
    expect(hex(cell(container, 0, 5).style.color)).toBe('#ffffff')
    result.destroy()
  })

  it('treats the default black font (theme 1, or rgb black) as automatic: no colour is set on the cell', async () => {
    const bytes = await patchXlsx(makeWorkbook([{ name: 'S', rows: [['a', 'b']] }]), {
      fonts: ['<b/><color theme="1"/>', '<i/><color rgb="FF000000"/>'],
      xfs: ['fontId="1"', 'fontId="2"'],
      cellXf: { S: { A1: 1, B1: 2 } },
    })
    const container = mount()
    const result = await renderDocument({ container, source: bytes, type: 'xlsx' })
    expect(cell(container, 0, 0).style.color).toBe('')
    expect(cell(container, 0, 0).classList.contains('odv-b')).toBe(true)
    expect(cell(container, 0, 1).style.color).toBe('')
    result.destroy()
  })

  it('resolves theme + tint and indexed font colours', async () => {
    const bytes = await patchXlsx(makeWorkbook([{ name: 'S', rows: [['a', 'b', 'c']] }]), {
      fonts: ['<color theme="4" tint="-0.25"/>', '<color indexed="10"/>', '<color indexed="22"/>'],
      xfs: ['fontId="1"', 'fontId="2"', 'fontId="3"'],
      cellXf: { S: { A1: 1, B1: 2, C1: 3 } },
    })
    const container = mount()
    const result = await renderDocument({ container, source: bytes, type: 'xlsx' })
    const a = hex(cell(container, 0, 0).style.color)
    expect(a).toMatch(/^#[0-9a-f]{6}$/)
    expect(a).not.toBe('#4f81bd') // darkened accent 1
    expect(hex(cell(container, 0, 1).style.color)).toBe('#ff0000')
    expect(cell(container, 0, 2).style.color).toBe('') // silver on white: below 3:1, so automatic
    result.destroy()
  })

  it('lets an explicit horizontal alignment override the number/text default', async () => {
    const bytes = await patchXlsx(makeWorkbook([{ name: 'S', rows: [[1, 'text', 2, true]] }]), {
      xfs: ['<xf fontId="0"><alignment horizontal="left"/></xf>', '<xf fontId="0"><alignment horizontal="right"/></xf>', '<xf fontId="0"><alignment horizontal="center"/></xf>', '<xf fontId="0"><alignment horizontal="general"/></xf>'],
      cellXf: { S: { A1: 1, B1: 2, C1: 3, D1: 4 } },
    })
    const container = mount()
    const result = await renderDocument({ container, source: bytes, type: 'xlsx' })
    expect(cell(container, 0, 0).className).toBe('odv-left') // a number, left-aligned
    expect(cell(container, 0, 1).className).toBe('odv-num') // text, right-aligned
    expect(cell(container, 0, 2).className).toBe('odv-ctr') // a number, centred
    expect(cell(container, 0, 3).className).toBe('odv-ctr') // general: the boolean default
    result.destroy()
  })

  it('wraps text inside a clipped box, and applies indent, vertical position and size caps', async () => {
    const bytes = await patchXlsx(makeWorkbook([{ name: 'S', rows: [['a long line that wraps', 'indented', 'wrapped and big', 'top']] }]), {
      fonts: FONTS,
      xfs: [
        '<xf fontId="0"><alignment wrapText="1"/></xf>',
        '<xf fontId="0"><alignment horizontal="left" indent="2"/></xf>',
        '<xf fontId="8" applyFont="1"><alignment wrapText="1"/></xf>',
        '<xf fontId="0"><alignment vertical="top"/></xf>',
      ],
      cellXf: { S: { A1: 1, B1: 2, C1: 3, D1: 4 } },
    })
    const container = mount()
    const result = await renderDocument({ container, source: bytes, type: 'xlsx' })
    const wrapped = cell(container, 0, 0)
    expect(wrapped.querySelector('div.odv-wrap')?.textContent).toBe('a long line that wraps')
    expect(wrapped.textContent).toBe('a long line that wraps')
    expect(cell(container, 0, 1).style.paddingLeft).toBe('28px')
    expect(cell(container, 0, 1).querySelector('.odv-wrap')).toBeNull()
    expect(cell(container, 0, 2).style.fontSize).toBe('') // wrapped text is never enlarged
    expect(cell(container, 0, 2).querySelector('.odv-wrap')).not.toBeNull()
    expect(cell(container, 0, 3).classList.contains('odv-top')).toBe(true)
    result.destroy()
  })

  it('keeps hyperlinks working inside wrapped, styled cells', async () => {
    const plain = makeWorkbook([{ name: 'S', rows: [['site']], links: { A1: 'https://example.test/' } }])
    const bytes = await patchXlsx(plain, { fonts: FONTS, xfs: ['<xf fontId="1" applyFont="1"><alignment wrapText="1"/></xf>'], cellXf: { S: { A1: 1 } } })
    const container = mount()
    const result = await renderDocument({ container, source: bytes, type: 'xlsx' })
    const a = cell(container, 0, 0).querySelector<HTMLAnchorElement>('.odv-wrap a')!
    expect(a.getAttribute('href')).toBe('https://example.test/')
    expect(cell(container, 0, 0).classList.contains('odv-b')).toBe(true)
    result.destroy()
  })

  it('maps styles onto the visible grid when rows and columns are hidden', async () => {
    const rows = [
      ['a1', 'b1', 'c1'],
      ['a2', 'b2', 'c2'],
      ['a3', 'b3', 'c3'],
      ['a4', 'b4', 'c4'],
    ]
    const bytes = await patchXlsx(makeWorkbook([{ name: 'S', rows, hiddenRows: [1], hiddenCols: [0] }]), {
      fonts: FONTS,
      xfs: ['fontId="1" applyFont="1"', 'fontId="2" applyFont="1"'],
      cellXf: { S: { B3: 1, C4: 2, A3: 1, B2: 2 } },
    })
    const container = mount()
    const result = await renderDocument({ container, source: bytes, type: 'xlsx' })
    // Visible grid: rows 1, 3, 4 and columns B, C.
    expect(cell(container, 1, 0).textContent).toBe('b3')
    expect(cell(container, 1, 0).classList.contains('odv-b')).toBe(true)
    expect(cell(container, 2, 1).textContent).toBe('c4')
    expect(cell(container, 2, 1).classList.contains('odv-i')).toBe(true)
    expect(cell(container, 0, 0).className).toBe('') // b1
    expect(cell(container, 0, 1).className).toBe('') // c1
    expect(container.querySelectorAll('td.odv-b, td.odv-i')).toHaveLength(2) // hidden A3 / B2 are not shown
    result.destroy()
  })

  it('honours the maxRows cap and still styles the rows it keeps', async () => {
    const rows = Array.from({ length: 30 }, (_, r) => [`r${r}`])
    const bytes = await patchXlsx(makeWorkbook([{ name: 'S', rows }]), {
      fonts: FONTS,
      xfs: ['fontId="1" applyFont="1"'],
      cellXf: { S: { A3: 1, A5: 1, A25: 1 } },
    })
    const container = mount()
    const result = await renderDocument({ container, source: bytes, type: 'xlsx', xlsx: { maxRows: 10 } })
    expect(cell(container, 2, 0).classList.contains('odv-b')).toBe(true)
    expect(cell(container, 4, 0).classList.contains('odv-b')).toBe(true)
    expect(container.querySelectorAll('td.odv-b')).toHaveLength(2) // A25 is beyond the cap
    expect(container.querySelectorAll('tbody tr[data-row]')).toHaveLength(10)
    result.destroy()
  })

  it('styles a sheet that does not start at A1', async () => {
    const plain = makeWorkbook([{ name: 'S', rows: [['x', 'y'], ['z', 'w']] }])
    const bytes = await patchXlsx(plain, { fonts: FONTS, xfs: ['fontId="1" applyFont="1"'], cellXf: { S: { A1: 1 } } })
    // Shift the used range: move the data to C3 in the raw XML.
    const JSZip = (await import('jszip')).default
    const zip = await JSZip.loadAsync(bytes)
    let xml = await zip.file('xl/worksheets/sheet1.xml')!.async('string')
    xml = xml
      .replace('<dimension ref="A1:B2"/>', '<dimension ref="C3:D4"/>')
      .replace('<row r="1">', '<row r="3">').replace('<row r="2">', '<row r="4">')
      .replace(/r="A1"/, 'r="C3"').replace(/r="B1"/, 'r="D3"').replace(/r="A2"/, 'r="C4"').replace(/r="B2"/, 'r="D4"')
    zip.file('xl/worksheets/sheet1.xml', xml)
    const shifted = await zip.generateAsync({ type: 'uint8array' })
    const container = mount()
    const result = await renderDocument({ container, source: shifted, type: 'xlsx' })
    expect(cell(container, 0, 0).textContent).toBe('x')
    expect(cell(container, 0, 0).classList.contains('odv-b')).toBe(true)
    expect(cell(container, 1, 0).classList.contains('odv-b')).toBe(false)
    result.destroy()
  })

  it('leaves .xls and .ods workbooks as they were (no font styles) without breaking', async () => {
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['a', 1]]), 'S')
    for (const bookType of ['biff8', 'ods'] as const) {
      const bytes = new Uint8Array(XLSX.write(wb, { type: 'array', bookType }) as ArrayBuffer)
      const container = mount()
      const result = await renderDocument({ container, source: bytes, type: 'xlsx' })
      expect(cell(container, 0, 0).textContent).toBe('a')
      expect(container.querySelector('td.odv-b, td.odv-i, td.odv-u, .odv-wrap')).toBeNull()
      result.destroy()
    }
  })

  it('does not read worksheet XML for workbooks without any font style', async () => {
    const bytes = await patchXlsx(makeWorkbook([{ name: 'S', rows: [['a']] }]), {
      fills: FILLS,
      xfs: ['fillId="2"'],
      cellXf: { S: { A1: 1 } },
    })
    const JSZip = (await import('jszip')).default
    const zip = await JSZip.loadAsync(bytes)
    const files: Record<string, { content: Uint8Array }> = {}
    for (const name of Object.keys(zip.files)) if (!zip.files[name]!.dir) files[name] = { content: await zip.file(name)!.async('uint8array') }
    expect(createCellStyles(files, ['S'], undefined)).toBeUndefined()
  })
})

describe('createCellStyles', () => {
  class Spy extends Uint8Array {
    static scans = 0
    override indexOf(...args: Parameters<Uint8Array['indexOf']>): number {
      Spy.scans++
      return super.indexOf(...args)
    }
  }
  it('scans a sheet on its first lookup only, once, and only the rows below the cap', async () => {
    const bytes = await patchXlsx(makeWorkbook([{ name: 'One', rows: [['a']] }, { name: 'Two', rows: [['b'], ['c']] }]), {
      fonts: FONTS,
      xfs: ['fontId="1" applyFont="1"'],
      cellXf: { One: { A1: 1 }, Two: { A1: 1, A2: 1 } },
    })
    const JSZip = (await import('jszip')).default
    const zip = await JSZip.loadAsync(bytes)
    const files: Record<string, { content: Uint8Array }> = {}
    for (const name of Object.keys(zip.files)) {
      if (zip.files[name]!.dir) continue
      const buf = await zip.file(name)!.async('uint8array')
      files[name] = { content: name.startsWith('xl/worksheets/') ? Spy.from(buf) : buf }
    }
    const styles = createCellStyles(files, ['One', 'Two'], undefined)!
    expect(Spy.scans).toBe(0) // creating it reads no sheet
    const one = styles.forSheet(0, 100)!
    const two = styles.forSheet(1, 1)! // only the first row of "Two"
    expect(Spy.scans).toBe(0)
    expect(one.at(0, 0)?.bold).toBe(true)
    const after1 = Spy.scans
    expect(after1).toBeGreaterThan(0)
    expect(one.at(0, 0)?.bold).toBe(true)
    expect(one.at(5, 5)).toBeUndefined()
    expect(Spy.scans).toBe(after1) // scanned once
    expect(two.at(0, 0)?.bold).toBe(true)
    expect(two.at(1, 0)).toBeUndefined() // beyond the cap
    expect(styles.forSheet(0, 100)).toBe(one)
  })
})

describe('createPresenter', () => {
  const st = (s: XfStyle): XfStyle => s
  it('caches per format, fill and surface, and follows the surface colour', () => {
    let surface = '#ffffff'
    const p = createPresenter(() => surface)
    const white = st({ color: '#ffffff', bold: true })
    expect(p.info(white, undefined, undefined)?.color).toBeUndefined()
    expect(p.info(white, undefined, undefined)).toBe(p.info(white, undefined, undefined)) // cached
    surface = '#1e1e23' // dark theme
    expect(p.info(white, undefined, undefined)?.color).toBe('#ffffff')
    const grey = st({ color: '#333333' })
    expect(p.info(grey, undefined, undefined)?.color).toBeUndefined()
    surface = '#ffffff'
    expect(p.info(grey, undefined, undefined)?.color).toBe('#333333')
    // A coloured font that fails keeps its hue: dark red on the dark surface becomes a lighter red.
    surface = '#1e1e23'
    const red = p.info(st({ color: '#c00000' }), undefined, undefined)?.color
    expect(red).toBeDefined()
    expect(red).not.toBe('#c00000')
    expect(parseInt(red!.slice(1, 3), 16)).toBeGreaterThan(parseInt(red!.slice(3, 5), 16) * 2)
  })

  it('returns nothing for a plain cell and the print colour is checked against white', () => {
    const p = createPresenter(() => '#1e1e23')
    expect(p.info(undefined, undefined, undefined)).toBeUndefined()
    expect(p.info(undefined, 'right', undefined)).toEqual({ align: 'right' })
    expect(p.text(undefined)).toBeUndefined()
    expect(p.text(st({ color: '#ffffff', bold: true }))).toEqual({ bold: true }) // white: invisible on paper
    expect(p.text(st({ color: '#c00000', underline: 2, halign: 'right' }))).toEqual({ color: '#c00000', underline: 'double', align: 'right' })
    // Light colours are darkened for white paper instead of dropped.
    const amber = p.text(st({ color: '#ffc000' }))?.color
    expect(amber).toBeDefined()
    expect(amber).not.toBe('#ffc000')
  })
})

describe('parseComputedColor', () => {
  it('reads what getComputedStyle returns', () => {
    expect(parseComputedColor('rgb(30, 30, 35)')).toBe('#1e1e23')
    expect(parseComputedColor('rgba(255, 255, 255, 1)')).toBe('#ffffff')
    expect(parseComputedColor('rgb(0 128 255 / 0.5)')).toBe('#0080ff')
    expect(parseComputedColor('color(srgb 1 0 0)')).toBe('#ff0000')
    expect(parseComputedColor('')).toBeUndefined()
    expect(parseComputedColor('var(--odv-surface)')).toBeUndefined()
  })
})

describe('xlsx: print and clipboard carry the text style', () => {
  const build = async () =>
    patchXlsx(makeWorkbook([{ name: 'S', rows: [['bold', 'red & <b>', 'white', 'plain']] }]), {
      fonts: FONTS,
      xfs: ['fontId="1" applyFont="1"', '<xf fontId="4" applyFont="1"><alignment horizontal="right"/></xf>', 'fontId="5" applyFont="1"'],
      cellXf: { S: { A1: 1, B1: 2, C1: 3 } },
    })

  it('print HTML: classes for the fixed styles, a validated colour, nothing for unstyled cells', async () => {
    const container = mount()
    const result = await renderDocument({ container, source: await build(), type: 'xlsx' })
    const html = result.getPrintHtml!()
    expect(html).toContain('<td class="odv-pb">bold</td>')
    expect(html).toContain('<td class="odv-pr" style="color:#c00000">red &amp; &lt;b&gt;</td>')
    expect(html).toContain('<td>white</td>') // white on white paper: dropped
    expect(html).toContain('<td>plain</td>')
    result.destroy()
  })

  it('copy HTML: inline styles, escaped; plain text untouched', async () => {
    const container = mount()
    const result = await renderDocument({ container, source: await build(), type: 'xlsx' })
    const table = container.querySelector('table')!
    cell(container, 0, 0).dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))
    table.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', ctrlKey: true, bubbles: true, cancelable: true }))
    const data = copyOf(table)
    expect(data['text/plain']).toBe('bold\tred & <b>\twhite\tplain')
    expect(data['text/html']).toContain('<td style="font-weight:bold">bold</td>')
    expect(data['text/html']).toContain('<td style="color:#c00000;text-align:right">red &amp; &lt;b&gt;</td>')
    expect(data['text/html']).toContain('<td>white</td>')
    result.destroy()
  })

  it('combines underline, strike-through and double underline in the copied style', async () => {
    const bytes = await patchXlsx(makeWorkbook([{ name: 'S', rows: [['a', 'b']] }]), {
      fonts: FONTS,
      xfs: ['fontId="2" applyFont="1"', 'fontId="3" applyFont="1"'],
      cellXf: { S: { A1: 1, B1: 2 } },
    })
    const container = mount()
    const result = await renderDocument({ container, source: bytes, type: 'xlsx' })
    const table = container.querySelector('table')!
    cell(container, 0, 0).dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))
    table.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', ctrlKey: true, bubbles: true, cancelable: true }))
    const html = copyOf(table)['text/html']!
    expect(html).toContain('<td style="font-style:italic;text-decoration:underline">a</td>')
    expect(html).toContain('<td style="text-decoration:underline line-through double">b</td>')
    result.destroy()
  })
})
