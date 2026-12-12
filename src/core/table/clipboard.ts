import type { TableSource } from './VirtualTable'
import { escapeHtml } from './html'

/** A normalized, inclusive cell range (0-based, relative to the data rows). */
export interface CellRange {
  r0: number
  c0: number
  r1: number
  c1: number
}

/** TSV cell the way spreadsheets expect it: quoted when it holds a tab, newline or quote. */
function tsvCell(text: string): string {
  return /["\t\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

/**
 * The cells of `range` read from the source DATA (so rows outside the rendered
 * window are included) as tab-separated text and as an HTML table.
 */
export function rangeToClipboard(source: TableSource, range: CellRange): { text: string; html: string } {
  const text: string[] = []
  const html: string[] = ['<table><tbody>']
  const CHUNK = 5000
  for (let start = range.r0; start <= range.r1; start += CHUNK) {
    const rows = source.getRows(start, Math.min(range.r1 + 1, start + CHUNK))
    for (const cells of rows) {
      const line: string[] = []
      const tds: string[] = []
      for (let c = range.c0; c <= range.c1; c++) {
        const v = String(cells[c] ?? '')
        line.push(tsvCell(v))
        tds.push(`<td>${escapeHtml(v)}</td>`)
      }
      text.push(line.join('\t'))
      html.push(`<tr>${tds.join('')}</tr>`)
    }
  }
  html.push('</tbody></table>')
  return { text: text.join('\n'), html: html.join('') }
}
