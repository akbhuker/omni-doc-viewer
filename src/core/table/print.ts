import { buildMergeMaps, type TableSource } from './VirtualTable'
import { escapeHtml } from './html'
import type { CellTextStyle } from './VirtualTable'

/** CSS for the markup produced by {@link tablePrintHtml}; included by the print frame. */
export const PRINT_TABLE_CSS = `
.odv-print-table{border-collapse:collapse;width:100%;font-size:11px;line-height:1.35;color:#000}
.odv-print-table th,.odv-print-table td{border:1px solid #bbb;padding:2px 6px;text-align:left;vertical-align:top;
  white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word}
.odv-print-table th{background:#f0f0f0;font-weight:600}
.odv-print-table thead{display:table-header-group}
.odv-print-table tr{break-inside:avoid;page-break-inside:avoid}
.odv-print-table .odv-pb{font-weight:700}
.odv-print-table .odv-pi{font-style:italic}
.odv-print-table .odv-pu{text-decoration:underline}
.odv-print-table .odv-puu{text-decoration:underline double}
.odv-print-table .odv-ps{text-decoration:line-through}
.odv-print-table .odv-pu.odv-ps{text-decoration:underline line-through}
.odv-print-table .odv-puu.odv-ps{text-decoration:underline line-through double}
.odv-print-table .odv-pl{text-align:left}
.odv-print-table .odv-pc{text-align:center}
.odv-print-table .odv-pr{text-align:right}
.odv-print-notice{margin:0 0 6px;font-size:11px;color:#555}
`

export { escapeHtml }

/**
 * Attributes for a cell's text style: classes for the fixed styles (defined in {@link PRINT_TABLE_CSS}),
 * and the one arbitrary value, the colour, as a validated `#rrggbb` in a style attribute.
 */
function textStyleAttrs(t: CellTextStyle): string {
  const cls: string[] = []
  if (t.bold) cls.push('odv-pb')
  if (t.italic) cls.push('odv-pi')
  if (t.underline) cls.push(t.underline === 'double' ? 'odv-puu' : 'odv-pu')
  if (t.strike) cls.push('odv-ps')
  if (t.align) cls.push(t.align === 'left' ? 'odv-pl' : t.align === 'right' ? 'odv-pr' : 'odv-pc')
  let out = cls.length ? ` class="${cls.join(' ')}"` : ''
  if (t.color && /^#[0-9a-f]{6}$/i.test(t.color)) out += ` style="color:${t.color}"`
  return out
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
        const ts = source.getCellTextStyle?.(start + i, c)
        if (ts) attr += textStyleAttrs(ts)
        parts.push(`<td${attr}>${escapeHtml(String(cells[c] ?? ''))}</td>`)
      }
      parts.push('</tr>')
    }
    out.push(parts.join(''))
  }
  out.push('</tbody></table>')
  return out.join('')
}
