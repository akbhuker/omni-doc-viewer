import * as XLSX from '@e965/xlsx'
import JSZip from 'jszip'

/** Build an .xlsx in memory from a description (runs in Node and browsers). */
export function makeWorkbook(sheets: Array<{
  name: string
  rows: unknown[][]
  hidden?: 0 | 1 | 2
  merges?: string[] // e.g. 'A1:C1'
  colWidths?: number[] // px
  hiddenCols?: number[] // 0-based column indexes
  hiddenRows?: number[] // 0-based row indexes
  /** Hyperlinks by cell address, e.g. `{ A1: 'https://x.test', B1: '#Sheet2!B3' }`. */
  links?: Record<string, string>
}>): Uint8Array {
  const wb = XLSX.utils.book_new()
  sheets.forEach((s) => {
    const ws = XLSX.utils.aoa_to_sheet(s.rows)
    if (s.merges) ws['!merges'] = s.merges.map((m) => XLSX.utils.decode_range(m))
    if (s.colWidths || s.hiddenCols) {
      const n = Math.max(s.colWidths?.length ?? 0, ...(s.hiddenCols ?? []).map((c) => c + 1))
      ws['!cols'] = Array.from({ length: n }, (_, c) => {
        const col: XLSX.ColInfo = {}
        const wpx = s.colWidths?.[c]
        if (wpx) col.wpx = wpx
        if (s.hiddenCols?.includes(c)) col.hidden = true
        return col
      })
    }
    if (s.hiddenRows) {
      const n = Math.max(...s.hiddenRows.map((r) => r + 1))
      ws['!rows'] = Array.from({ length: n }, (_, r) => (s.hiddenRows!.includes(r) ? { hidden: true } : {}))
    }
    for (const [addr, target] of Object.entries(s.links ?? {})) {
      if (ws[addr]) ws[addr].l = { Target: target }
    }
    XLSX.utils.book_append_sheet(wb, ws, s.name)
  })
  wb.Workbook = wb.Workbook ?? {}
  wb.Workbook.Sheets = sheets.map((s) => ({ name: s.name, Hidden: s.hidden ?? 0 }))
  const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer
  return new Uint8Array(out)
}

export interface XlsxPatch {
  /** `<fill>` bodies, e.g. `<patternFill patternType="solid"><fgColor rgb="FF112233"/></patternFill>`. Fill 0 and 1 are the built-in none / gray125. */
  fills?: string[]
  /** `<font>` bodies appended after the workbook's own font 0, e.g. `<b/><sz val="11"/><color rgb="FFFF0000"/>`. They get fontId 1..n. */
  fonts?: string[]
  /**
   * Cell formats 1..n (format 0 is the default): attribute strings such as `fillId="2" applyFill="1"` or
   * `fontId="1" applyFont="1"` (they override the defaults), or a whole `<xf ...>...</xf>` element
   * (e.g. to carry an `<alignment/>`), which is written as it is.
   */
  xfs?: string[]
  /** `<xf>` entries of `cellStyleXfs` (index 1..n; 0 is the default), written as given. */
  styleXfs?: string[]
  /** Replaces the `<colors>` element of styles.xml (e.g. `<colors><indexedColors>...</indexedColors></colors>`). */
  colors?: string
  /** Drop the theme part, so theme colours cannot be read from the workbook. */
  noTheme?: boolean
  /** Per sheet name: cell address -> index into `xfs` (1-based, as the cellXfs index). */
  cellXf?: Record<string, Record<string, number>>
  /** Per sheet name: the `<pane .../>` tag to put into the sheet view. */
  pane?: Record<string, string>
  /** Per sheet name: the whole `<sheetData>` element (for sheets too big to build through SheetJS). */
  sheetData?: Record<string, string>
}

const DEFAULT_XF: Record<string, string> = { numFmtId: '0', fontId: '0', fillId: '0', borderId: '0' }

/** An `<xf>` from an attribute string (merged over the defaults) or a ready-made element. */
function xfElement(x: string): string {
  if (x.trimStart().startsWith('<')) return x
  const attrs = { ...DEFAULT_XF }
  for (const m of x.matchAll(/([\w:]+)="([^"]*)"/g)) attrs[m[1]!] = m[2]!
  return `<xf ${Object.entries(attrs).map(([k, v]) => `${k}="${v}"`).join(' ')}/>`
}

/**
 * Rewrite an .xlsx made by SheetJS (which writes no styles or panes) so that it
 * carries fills, cell formats and frozen panes, the way Excel writes them.
 */
export async function patchXlsx(bytes: Uint8Array, patch: XlsxPatch): Promise<Uint8Array> {
  const zip = await JSZip.loadAsync(bytes)
  if (patch.fills || patch.xfs || patch.fonts || patch.styleXfs || patch.colors) {
    let styles = await zip.file('xl/styles.xml')!.async('string')
    const fills = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>', ...(patch.fills ?? []).map((f) => `<fill>${f}</fill>`)]
    styles = styles.replace(/<fills[\s\S]*?<\/fills>/, `<fills count="${fills.length}">${fills.join('')}</fills>`)
    const font0 = /<font>[\s\S]*?<\/font>/.exec(/<fonts[\s\S]*?<\/fonts>/.exec(styles)![0])![0]
    const fonts = [font0, ...(patch.fonts ?? []).map((f) => `<font>${f}</font>`)]
    styles = styles.replace(/<fonts[\s\S]*?<\/fonts>/, `<fonts count="${fonts.length}">${fonts.join('')}</fonts>`)
    const xfs = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>', ...(patch.xfs ?? []).map(xfElement)]
    styles = styles.replace(/<cellXfs[\s\S]*?<\/cellXfs>/, `<cellXfs count="${xfs.length}">${xfs.join('')}</cellXfs>`)
    const styleXfs = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>', ...(patch.styleXfs ?? [])]
    styles = styles.replace(/<cellStyleXfs[\s\S]*?<\/cellStyleXfs>/, `<cellStyleXfs count="${styleXfs.length}">${styleXfs.join('')}</cellStyleXfs>`)
    if (patch.colors) styles = styles.replace('</styleSheet>', `${patch.colors}</styleSheet>`)
    zip.file('xl/styles.xml', styles)
  }
  if (patch.noTheme) {
    zip.remove('xl/theme/theme1.xml')
    zip.file('xl/_rels/workbook.xml.rels', (await zip.file('xl/_rels/workbook.xml.rels')!.async('string')).replace(/<Relationship\b[^>]*theme[^>]*\/>/g, ''))
  }
  const wbXml = await zip.file('xl/workbook.xml')!.async('string')
  const names = [...wbXml.matchAll(/<sheet\b[^>]*\bname="([^"]*)"/g)].map((m) => m[1]!)
  for (let i = 0; i < names.length; i++) {
    const name = names[i]!
    const path = `xl/worksheets/sheet${i + 1}.xml`
    let xml = await zip.file(path)!.async('string')
    const data = patch.sheetData?.[name]
    if (data) xml = xml.replace(/<sheetData[\s\S]*<\/sheetData>|<sheetData\/>/, data)
    const xfs = patch.cellXf?.[name]
    if (xfs) xml = xml.replace(/<c r="([A-Z]+\d+)"/g, (m, addr: string) => (xfs[addr] ? `${m} s="${xfs[addr]}"` : m))
    const pane = patch.pane?.[name]
    if (pane) xml = xml.replace(/<sheetView([^>]*?)\/>/, `<sheetView$1>${pane}</sheetView>`)
    zip.file(path, xml)
  }
  return zip.generateAsync({ type: 'uint8array' })
}
