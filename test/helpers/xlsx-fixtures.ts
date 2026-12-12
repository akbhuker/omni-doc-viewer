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
  /** `<xf>` attribute strings for cell formats 1..n (format 0 is the default), e.g. `fillId="2" applyFill="1"`. */
  xfs?: string[]
  /** Per sheet name: cell address -> index into `xfs` (1-based, as the cellXfs index). */
  cellXf?: Record<string, Record<string, number>>
  /** Per sheet name: the `<pane .../>` tag to put into the sheet view. */
  pane?: Record<string, string>
}

/**
 * Rewrite an .xlsx made by SheetJS (which writes no styles or panes) so that it
 * carries fills, cell formats and frozen panes, the way Excel writes them.
 */
export async function patchXlsx(bytes: Uint8Array, patch: XlsxPatch): Promise<Uint8Array> {
  const zip = await JSZip.loadAsync(bytes)
  if (patch.fills || patch.xfs) {
    let styles = await zip.file('xl/styles.xml')!.async('string')
    const fills = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>', ...(patch.fills ?? []).map((f) => `<fill>${f}</fill>`)]
    styles = styles.replace(/<fills[\s\S]*?<\/fills>/, `<fills count="${fills.length}">${fills.join('')}</fills>`)
    const xfs = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>', ...(patch.xfs ?? []).map((x) => `<xf numFmtId="0" fontId="0" borderId="0" ${x}/>`)]
    styles = styles.replace(/<cellXfs[\s\S]*?<\/cellXfs>/, `<cellXfs count="${xfs.length}">${xfs.join('')}</cellXfs>`)
    zip.file('xl/styles.xml', styles)
  }
  const wbXml = await zip.file('xl/workbook.xml')!.async('string')
  const names = [...wbXml.matchAll(/<sheet\b[^>]*\bname="([^"]*)"/g)].map((m) => m[1]!)
  for (let i = 0; i < names.length; i++) {
    const name = names[i]!
    const path = `xl/worksheets/sheet${i + 1}.xml`
    let xml = await zip.file(path)!.async('string')
    const xfs = patch.cellXf?.[name]
    if (xfs) xml = xml.replace(/<c r="([A-Z]+\d+)"/g, (m, addr: string) => (xfs[addr] ? `${m} s="${xfs[addr]}"` : m))
    const pane = patch.pane?.[name]
    if (pane) xml = xml.replace(/<sheetView([^>]*?)\/>/, `<sheetView$1>${pane}</sheetView>`)
    zip.file(path, xml)
  }
  return zip.generateAsync({ type: 'uint8array' })
}
