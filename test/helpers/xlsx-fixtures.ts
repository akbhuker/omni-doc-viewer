import * as XLSX from '@e965/xlsx'

/** Build an .xlsx in memory from a description (runs in Node and browsers). */
export function makeWorkbook(sheets: Array<{
  name: string
  rows: unknown[][]
  hidden?: 0 | 1 | 2
  merges?: string[] // e.g. 'A1:C1'
  colWidths?: number[] // px
  hiddenCols?: number[] // 0-based column indexes
  hiddenRows?: number[] // 0-based row indexes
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
    XLSX.utils.book_append_sheet(wb, ws, s.name)
  })
  wb.Workbook = wb.Workbook ?? {}
  wb.Workbook.Sheets = sheets.map((s) => ({ name: s.name, Hidden: s.hidden ?? 0 }))
  const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer
  return new Uint8Array(out)
}
