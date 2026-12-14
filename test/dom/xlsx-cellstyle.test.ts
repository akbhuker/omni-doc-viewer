import { describe, it, expect } from 'vitest'
import { parseStyleBook, scanCellXfs, INDEXED_COLORS, type XfStyle } from '../../src/core/renderers/xlsx/cellstyle'
import { contrastRatio, legibleColor } from '../../src/core/renderers/xlsx/style'

const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'
const sheet = (fonts: string[], xfs: string[], extra = '', styleXfs = ['<xf fontId="0"/>']): string =>
  `<styleSheet ${NS}>${extra}<fonts count="${fonts.length}">${fonts.map((f) => `<font>${f}</font>`).join('')}</fonts>` +
  `<cellStyleXfs count="${styleXfs.length}">${styleXfs.join('')}</cellStyleXfs>` +
  `<cellXfs count="${xfs.length}">${xfs.join('')}</cellXfs></styleSheet>`
const THEME = { themeElements: { clrScheme: [{ rgb: 'FFFFFF' }, { rgb: '000000' }, { rgb: 'EEECE1' }, { rgb: '1F497D' }, { rgb: '4F81BD' }] } }
const enc = (s: string): Uint8Array => new TextEncoder().encode(s)

describe('parseStyleBook: fonts', () => {
  const book = (font: string, themes: any = THEME): XfStyle | undefined =>
    parseStyleBook(sheet(['<sz val="11"/><name val="Calibri"/>', font], ['<xf fontId="0"/>', '<xf fontId="1" applyFont="1"/>']), themes).xfs[1]

  it('reads bold, italic, underline (single and double) and strike-through', () => {
    expect(book('<b/><i/><u/><strike/>')).toMatchObject({ bold: true, italic: true, underline: 1, strike: true })
    expect(book('<u val="double"/>')).toMatchObject({ underline: 2 })
    expect(book('<u val="doubleAccounting"/>')).toMatchObject({ underline: 2 })
    expect(book('<u val="singleAccounting"/>')).toMatchObject({ underline: 1 })
    expect(book('<b val="1"/>')).toMatchObject({ bold: true })
  })

  it('treats val="0", val="false" and u val="none" as off, and a plain font as nothing to show', () => {
    expect(book('<b val="0"/><i val="false"/><u val="none"/><strike val="0"/>')).toBeUndefined()
    expect(book('<sz val="11"/><color theme="1"/>')).toBeUndefined()
  })

  it('resolves rgb (ARGB or RGB), theme + tint, indexed and custom indexed colours', () => {
    expect(book('<color rgb="FFC00000"/>')?.color).toBe('#c00000')
    expect(book('<color rgb="00FF00"/>')?.color).toBe('#00ff00')
    expect(book('<color theme="4"/>')?.color).toBe('#4f81bd')
    expect(book('<color theme="3" tint="0.5"/>')?.color).toMatch(/^#[0-9a-f]{6}$/)
    expect(book('<color theme="3" tint="0.5"/>')?.color).not.toBe('#1f497d')
    expect(book('<color theme="0" tint="-0.5"/>')?.color).toBe('#808080')
    expect(book('<color indexed="10"/>')?.color).toBe('#ff0000')
    expect(book('<color indexed="23"/>')?.color).toBe('#808080')
    expect(book('<color indexed="62"/>')?.color).toBe('#333399')
    const custom = parseStyleBook(
      sheet(['<sz val="11"/>', '<color indexed="2"/>'], ['<xf fontId="0"/>', '<xf fontId="1"/>'], '<colors><indexedColors><rgbColor rgb="FF000000"/><rgbColor rgb="FFFFFFFF"/><rgbColor rgb="FF123456"/></indexedColors></colors>'),
      THEME,
    )
    expect(custom.xfs[1]?.color).toBe('#123456')
  })

  it('has the 64-colour indexed palette', () => {
    expect(INDEXED_COLORS).toHaveLength(64)
    expect(INDEXED_COLORS[0]).toBe('000000')
    expect(INDEXED_COLORS[1]).toBe('ffffff')
    expect(INDEXED_COLORS[63]).toBe('333333')
  })

  it('treats automatic, system and pure black colours as "automatic" (the viewer decides)', () => {
    expect(book('<color auto="1"/>')).toBeUndefined()
    expect(book('<color indexed="64"/>')).toBeUndefined() // system foreground
    expect(book('<color indexed="8"/>')).toBeUndefined() // black
    expect(book('<color rgb="FF000000"/>')).toBeUndefined()
    expect(book('<color theme="1"/>')).toBeUndefined() // dk1 is black in this theme
    expect(book('<color rgb="FF000000"/><b/>')?.color).toBeUndefined()
  })

  it('falls back to the Office palette when the workbook has no theme, and ignores unknown colours', () => {
    expect(book('<color theme="4"/>', undefined)?.color).toBe('#4f81bd')
    expect(book('<color theme="99"/>')).toBeUndefined()
    expect(book('<color indexed="200"/>')).toBeUndefined()
    expect(book('<color rgb="zzzzzz"/>')).toBeUndefined()
  })

  it('scales the size against the default font (font 0), clamped to a modest range', () => {
    const sized = (sz: string): number | undefined =>
      parseStyleBook(sheet(['<sz val="11"/>', `<sz val="${sz}"/>`], ['<xf fontId="0"/>', '<xf fontId="1"/>']), THEME).xfs[1]?.size
    expect(sized('11')).toBeUndefined()
    expect(sized('11.2')).toBeUndefined() // within 5 %
    expect(sized('14')).toBe(125)
    expect(sized('8')).toBe(85) // clamped
    expect(sized('40')).toBe(130) // clamped
  })
})

describe('parseStyleBook: cell formats', () => {
  const fonts = ['<sz val="11"/>', '<b/>']
  it('reads horizontal and vertical alignment, wrap text and indent', () => {
    const b = parseStyleBook(
      sheet(fonts, [
        '<xf fontId="0"/>',
        '<xf fontId="0"><alignment horizontal="center" vertical="top" wrapText="1"/></xf>',
        '<xf fontId="0"><alignment horizontal="right"/></xf>',
        '<xf fontId="0"><alignment horizontal="centerContinuous"/></xf>',
        '<xf fontId="0"><alignment horizontal="justify" vertical="center"/></xf>',
        '<xf fontId="0"><alignment horizontal="general"/></xf>',
        '<xf fontId="0"><alignment indent="2"/></xf>',
        '<xf fontId="0"><alignment horizontal="left" indent="3" wrapText="true"/></xf>',
        '<xf fontId="0"><alignment vertical="bottom"/></xf>',
      ]),
      THEME,
    )
    expect(b.xfs[0]).toBeUndefined()
    expect(b.xfs[1]).toMatchObject({ halign: 'center', valign: 'top', wrap: true })
    expect(b.xfs[2]).toMatchObject({ halign: 'right' })
    expect(b.xfs[3]).toMatchObject({ halign: 'center' })
    expect(b.xfs[4]).toMatchObject({ halign: 'left' })
    expect(b.xfs[4]?.valign).toBeUndefined() // centred is the grid's default
    expect(b.xfs[5]).toBeUndefined()
    expect(b.xfs[6]).toMatchObject({ halign: 'left', indent: 2 }) // an indent turns "general" into left
    expect(b.xfs[7]).toMatchObject({ halign: 'left', indent: 3, wrap: true })
    expect(b.xfs[8]).toMatchObject({ valign: 'bottom' })
  })

  it('takes the font and alignment from the style xf when the cell xf says applyFont/applyAlignment="0"', () => {
    const b = parseStyleBook(
      sheet(
        fonts,
        [
          '<xf fontId="0" xfId="1" applyFont="0" applyAlignment="0"><alignment horizontal="right"/></xf>',
          '<xf fontId="0" xfId="1"/>', // no apply flags: the cell xf's own font wins
          '<xf fontId="1" xfId="0" applyFont="0"/>', // style xf 0 has font 0
        ],
        '',
        ['<xf fontId="0"/>', '<xf fontId="1"><alignment horizontal="center"/></xf>'],
      ),
      THEME,
    )
    expect(b.xfs[0]).toMatchObject({ bold: true, halign: 'center' })
    expect(b.xfs[1]).toBeUndefined()
    expect(b.xfs[2]).toBeUndefined()
  })

  it('defaults a missing fontId to the default font and a missing xfId to no style', () => {
    const b = parseStyleBook(sheet(fonts, ['<xf/>', '<xf fontId="9"/>', '<xf fontId="1"/>']), THEME)
    expect(b.xfs[0]).toBeUndefined()
    expect(b.xfs[1]).toBeUndefined() // font id out of range
    expect(b.xfs[2]).toMatchObject({ bold: true })
  })

  it('ignores the fonts of differential formats (dxfs) and survives namespace prefixes and junk', () => {
    const xml =
      `<x:styleSheet xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><x:fonts count="2"><x:font><x:sz val="11"/></x:font><x:font><x:i/></x:font></x:fonts>` +
      `<x:cellXfs count="2"><x:xf fontId="0"/><x:xf fontId="1"/></x:cellXfs><x:dxfs count="1"><x:dxf><x:font><x:b/></x:font></x:dxf></x:dxfs></x:styleSheet>`
    const b = parseStyleBook(xml, THEME)
    expect(b.xfs[1]).toMatchObject({ italic: true })
    expect(b.xfs[1]?.bold).toBeFalsy()
    expect(parseStyleBook('not xml at all', THEME).xfs).toEqual([])
    expect(parseStyleBook('<styleSheet/>', THEME).xfs).toEqual([])
  })

  it('shares one object between xfs that look the same', () => {
    const b = parseStyleBook(sheet(fonts, ['<xf fontId="0"/>', '<xf fontId="1"/>', '<xf fontId="1" numFmtId="4"/>']), THEME)
    expect(b.xfs[1]).toBe(b.xfs[2])
  })
})

describe('scanCellXfs', () => {
  const all = (): boolean => true
  const xml = (rows: string): Uint8Array => enc(`<worksheet><sheetViews/><sheetData>${rows}</sheetData><cols><col min="1"/></cols></worksheet>`)

  it('maps cells to their xf index and skips s=0 and cells without s', () => {
    const map = scanCellXfs(
      xml('<row r="1"><c r="A1" s="3" t="s"><v>0</v></c><c r="B1"><v>1</v></c><c r="C1" s="0"/><c r="D1" s="2"/></row><row r="7"><c r="B7" s="12"><v>1</v></c></row>'),
      { xfCount: 20, endRow: 100, keep: all },
    )
    expect(map.get(0, 0)).toBe(3)
    expect(map.get(0, 1)).toBe(0)
    expect(map.get(0, 2)).toBe(0)
    expect(map.get(0, 3)).toBe(2)
    expect(map.get(6, 1)).toBe(12)
    expect(map.get(6, 0)).toBe(0)
    expect(map.count).toBe(3)
  })

  it('is not fooled by <col>, <cfRule>, <c> text inside strings or attributes in any order', () => {
    const map = scanCellXfs(
      xml(
        '<row r="1" s="9" customFormat="1"><c t="inlineStr" s=\'4\' r="A1"><is><t>&lt;c r="Z9" s="5"/&gt;</t></is></c><c r="B1" t="n" s="6"><f>SUM(A1)</f><v>1</v></c></row>',
      ),
      { xfCount: 20, endRow: 100, keep: all },
    )
    expect(map.get(0, 0)).toBe(4)
    expect(map.get(0, 1)).toBe(6)
    expect(map.get(8, 25)).toBe(0)
    expect(map.count).toBe(2)
  })

  it('stops at the row limit and ignores anything after sheetData', () => {
    const rows = Array.from({ length: 50 }, (_, r) => `<row r="${r + 1}"><c r="A${r + 1}" s="1"/></row>`).join('')
    const map = scanCellXfs(enc(`<worksheet><sheetData>${rows}</sheetData><x><c r="A60" s="1"/></x></worksheet>`), { xfCount: 5, endRow: 10, keep: all })
    expect(map.count).toBe(10)
    expect(map.get(9, 0)).toBe(1)
    expect(map.get(10, 0)).toBe(0)
    expect(map.get(59, 0)).toBe(0)
  })

  it('keeps only xfs the caller wants and drops indexes beyond the table', () => {
    const map = scanCellXfs(xml('<row r="1"><c r="A1" s="1"/><c r="B1" s="2"/><c r="C1" s="50"/></row>'), { xfCount: 5, endRow: 9, keep: (xf) => xf === 2 })
    expect(map.count).toBe(1)
    expect(map.get(0, 1)).toBe(2)
    expect(map.get(0, 0)).toBe(0)
    expect(map.get(0, 2)).toBe(0)
  })

  it('numbers cells and rows that carry no r attribute, and copes with prefixed tags', () => {
    const map = scanCellXfs(enc('<x:worksheet><x:sheetData><x:row><x:c s="1"/><x:c s="2"/></x:row><x:row><x:c s="3"/><x:c r="E2" s="4"/><x:c s="5"/></x:row></x:sheetData></x:worksheet>'), {
      xfCount: 9,
      endRow: 99,
      keep: all,
    })
    expect(map.get(0, 0)).toBe(1)
    expect(map.get(0, 1)).toBe(2)
    expect(map.get(1, 0)).toBe(3)
    expect(map.get(1, 4)).toBe(4)
    expect(map.get(1, 5)).toBe(5)
  })

  it('handles lowercase and wide references and out-of-order cells', () => {
    const map = scanCellXfs(xml('<row r="3"><c r="XFD3" s="1"/><c r="A3" s="2"/></row><row r="2"><c r="b2" s="3"/></row>'), { xfCount: 9, endRow: 99, keep: all })
    expect(map.get(2, 16383)).toBe(1)
    expect(map.get(2, 0)).toBe(2)
    expect(map.get(1, 1)).toBe(3)
  })

  it('copes with truncated and empty input', () => {
    expect(scanCellXfs(enc('<sheetData><row r="1"><c r="A1" s="1'), { xfCount: 5, endRow: 9, keep: all }).count).toBe(0)
    expect(scanCellXfs(new Uint8Array(0), { xfCount: 5, endRow: 9, keep: all }).get(0, 0)).toBe(0)
    expect(scanCellXfs(enc('<'), { xfCount: 5, endRow: 9, keep: all }).count).toBe(0)
  })

  it('holds a million styled cells in about ten bytes each', () => {
    const rows: string[] = []
    for (let r = 1; r <= 20_000; r++) rows.push(`<row r="${r}">${Array.from({ length: 10 }, (_, c) => `<c r="${String.fromCharCode(65 + c)}${r}" s="${1 + (c % 3)}"><v>1</v></c>`).join('')}</row>`)
    const map = scanCellXfs(xml(rows.join('')), { xfCount: 9, endRow: 1e6, keep: all })
    expect(map.count).toBe(200_000)
    expect(map.bytes).toBeLessThanOrEqual(200_000 * 10 + 20)
    expect(map.get(19_999, 9)).toBe(1)
    expect(map.get(12_345, 4)).toBe(2)
  })
})

describe('contrastRatio', () => {
  it('is the WCAG ratio', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 0)
    expect(contrastRatio('ffffff', '#ffffff')).toBeCloseTo(1, 5)
    expect(contrastRatio('#777777', '#ffffff')).toBeCloseTo(4.48, 1)
    expect(contrastRatio('#ffffff', '#777777')).toBeCloseTo(4.48, 1) // symmetric
  })
})

describe('legibleColor', () => {
  const rgbOf = (hex: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number]
  const hue = (hex: string): number => {
    const [r, g, b] = rgbOf(hex).map((v) => v / 255) as [number, number, number]
    const max = Math.max(r, g, b)
    const d = max - Math.min(r, g, b)
    const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4
    return h * 60
  }
  const DARK = '#1e1e23'

  it('keeps a colour that already has 3:1', () => {
    expect(legibleColor('#c00000', '#ffffff')).toBe('#c00000')
    expect(legibleColor('#ffc000', DARK)).toBe('#ffc000')
  })

  it('lightens red and green on a dark surface, keeping the hue, to 4.5:1', () => {
    for (const fg of ['#c00000', '#375623']) {
      const out = legibleColor(fg, DARK)!
      expect(out).not.toBe(fg)
      expect(contrastRatio(out, DARK)).toBeGreaterThanOrEqual(4.5)
      expect(Math.abs(hue(out) - hue(fg))).toBeLessThan(6)
      const [r, g, b] = rgbOf(out)
      const [r0, g0, b0] = rgbOf(fg)
      expect(Math.sign(r - g)).toBe(Math.sign(r0 - g0)) // red stays red-dominant, green green-dominant
      expect(Math.sign(g - b)).toBe(Math.sign(g0 - b0))
      expect(r + g + b).toBeGreaterThan(r0 + g0 + b0) // and lighter
    }
  })

  it('darkens light colours on white: amber stays amber', () => {
    const out = legibleColor('#ffc000', '#ffffff')!
    expect(contrastRatio(out, '#ffffff')).toBeGreaterThanOrEqual(4.5)
    expect(Math.abs(hue(out) - hue('#ffc000'))).toBeLessThan(6)
    const [r, g, b] = rgbOf(out)
    expect(r).toBeGreaterThan(g)
    expect(g).toBeGreaterThan(b)
    expect(r + g + b).toBeLessThan(255 + 192)
  })

  it('works against a fill too, in whichever direction reaches the contrast', () => {
    const out = legibleColor('#c00000', '#1f4e79')!
    expect(contrastRatio(out, '#1f4e79')).toBeGreaterThanOrEqual(3)
    expect(rgbOf(out)[0]).toBeGreaterThan(rgbOf(out)[1]!)
    const onMid = legibleColor('#c00000', '#767676')!
    expect(contrastRatio(onMid, '#767676')).toBeGreaterThanOrEqual(3)
  })

  it('has no hue to keep for greys and white: those fall back to automatic', () => {
    expect(legibleColor('#333333', DARK)).toBeUndefined()
    expect(legibleColor('#ffffff', '#ffffff')).toBeUndefined()
    expect(legibleColor('#c0c0c0', '#ffffff')).toBeUndefined()
    expect(legibleColor('#777777', '#808080')).toBeUndefined()
  })
})
