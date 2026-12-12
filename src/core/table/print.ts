import { buildMergeMaps, type TableSource } from './VirtualTable'

/** CSS for the markup produced by {@link tablePrintHtml}; included by the print frame. */
export const PRINT_TABLE_CSS = `
.odv-print-table{border-collapse:collapse;width:100%;font-size:11px;line-height:1.35;color:#000}
.odv-print-table th,.odv-print-table td{border:1px solid #bbb;padding:2px 6px;text-align:left;vertical-align:top;
  white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word}
.odv-print-table th{background:#f0f0f0;font-weight:600}
.odv-print-table thead{display:table-header-group}
.odv-print-table tr{break-inside:avoid;page-break-inside:avoid}
.odv-print-notice{margin:0 0 6px;font-size:11px;color:#555}
`

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ESC[c]!)
}

/**
 * A complete, plain, HTML-escaped table of every row in `source` (not just the
 * virtualized window). The header lives in `<thead>` so it repeats on each
 * printed page. Horizontal merges become `colspan`.
 */
export function tablePrintHtml(source: TableSource, opts: { notice?: string } = {}): string {
  const out: string[] = []
  if (opts.notice) out.push(`<p class="odv-print-notice">${escapeHtml(opts.notice)}</p>`)
  out.push('<table class="odv-print-table">')
  if (source.header && source.colCount > 0) {
    out.push('<thead><tr>')
    for (let c = 0; c < source.colCount; c++) out.push(`<th scope="col">${escapeHtml(source.header[c] ?? '')}</th>`)
    out.push('</tr></thead>')
  }
  out.push('<tbody>')
  const { spanAt, covered } = buildMergeMaps(source.merges)
  const hasMerges = spanAt.size > 0
  const CHUNK = 1000
  for (let start = 0; start < source.rowCount; start += CHUNK) {
    const rows = source.getRows(start, Math.min(source.rowCount, start + CHUNK))
    const parts: string[] = []
    for (let i = 0; i < rows.length; i++) {
      const cells = rows[i]!
      parts.push('<tr>')
      for (let c = 0; c < source.colCount; c++) {
        let attr = ''
        if (hasMerges) {
          const key = `${start + i}:${c}`
          if (covered.has(key)) continue
          const span = spanAt.get(key)
          if (span) attr = ` colspan="${span}"`
        }
        parts.push(`<td${attr}>${escapeHtml(String(cells[c] ?? ''))}</td>`)
      }
      parts.push('</tr>')
    }
    out.push(parts.join(''))
  }
  out.push('</tbody></table>')
  return out.join('')
}
