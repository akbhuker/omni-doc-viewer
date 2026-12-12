import { RenderError, type Renderer, type SearchProvider } from '../../types'
import { createVirtualTable, type TableSource, type VirtualTable } from '../../table/VirtualTable'
import { createTableSearchProvider } from '../../table/search'
import { tablePrintHtml } from '../../table/print'
import { assertOdsSize } from './ods'
import { joinPages, rowsToTsv } from '../../text-extract'

export const DEFAULT_MAX_ROWS = 200_000

interface SheetInfo {
  name: string
  hidden: number
  ws: any
}

interface SheetExtent {
  range: { s: { r: number; c: number }; e: { r: number; c: number } }
  /** Parsed rows kept (after the maxRows cap). */
  rowCount: number
  colCount: number
  truncated?: { rows: number; total: number }
}

/** Cheap size info for a sheet (reads range strings only). */
function sheetExtent(XLSX: any, ws: any, maxRows: number): SheetExtent | undefined {
  const ref: string | undefined = ws?.['!ref']
  if (!ref) return undefined
  const range = XLSX.utils.decode_range(ref)
  const full = ws['!fullref'] ? XLSX.utils.decode_range(ws['!fullref']) : range
  const parsedRows = range.e.r - range.s.r + 1
  const totalRows = full.e.r - full.s.r + 1
  const rowCount = Math.min(parsedRows, maxRows)
  const colCount = Math.max(1, Math.max(range.e.c, full.e.c) - range.s.c + 1)
  // Counts are parsed-vs-total rows; hidden rows never enter into it.
  return { range, rowCount, colCount, truncated: totalRows > rowCount ? { rows: rowCount, total: totalRows } : undefined }
}

const noticeText = (cut: { rows: number; total: number }): string =>
  `Showing first ${cut.rows.toLocaleString()} of ${cut.total.toLocaleString()} rows`

/**
 * A lazily-built TableSource over one worksheet (rows decoded on demand).
 * Unless `showHidden`, rows/columns flagged hidden in the workbook are left
 * out: `rowCount`/`colCount`/`merges` then describe the VISIBLE grid while the
 * header keeps the real column letters.
 */
function sheetSource(
  XLSX: any,
  ws: any,
  maxRows: number,
  showHidden: boolean,
): { source: TableSource; truncated?: { rows: number; total: number }; hidden?: { rows: number; cols: number } } {
  const ext = sheetExtent(XLSX, ws, maxRows)
  if (!ext) return { source: { rowCount: 0, colCount: 1, header: ['A'], getRows: () => [] } }
  const { range, rowCount, colCount, truncated } = ext
  const cols: Array<{ wpx?: number; wch?: number; hidden?: boolean } | undefined> = ws['!cols'] ?? []
  const rowInfo: Array<{ hidden?: boolean } | undefined> = ws['!rows'] ?? []

  // Visible column offsets (relative to range.s.c); undefined = all, contiguous.
  let visCols: number[] | undefined
  let hiddenCols = 0
  if (!showHidden) {
    const keep: number[] = []
    for (let c = 0; c < colCount; c++) if (!cols[range.s.c + c]?.hidden) keep.push(c)
    hiddenCols = colCount - keep.length
    if (hiddenCols > 0) visCols = keep
  }
  // Visible row offsets (relative to range.s.r); undefined = all, contiguous.
  let visRows: Int32Array | undefined
  let rowBefore: Int32Array | undefined // rowBefore[r] = visible rows with offset < r
  let hiddenRows = 0
  if (!showHidden && rowInfo.length > range.s.r) {
    const limit = Math.min(rowCount, rowInfo.length - range.s.r)
    for (let r = 0; r < limit; r++) if (rowInfo[range.s.r + r]?.hidden) hiddenRows++
    if (hiddenRows > 0) {
      visRows = new Int32Array(rowCount - hiddenRows)
      rowBefore = new Int32Array(rowCount + 1)
      let v = 0
      for (let r = 0; r < rowCount; r++) {
        rowBefore[r] = v
        if (!rowInfo[range.s.r + r]?.hidden) visRows[v++] = r
      }
      rowBefore[rowCount] = v
    }
  }
  const allColsHidden = visCols?.length === 0

  const outCols = visCols ? visCols.length : colCount
  const outRows = allColsHidden ? 0 : visRows ? visRows.length : rowCount
  const header = (visCols ?? Array.from({ length: colCount }, (_, c) => c)).map((c) => String(XLSX.utils.encode_col(range.s.c + c)))
  const colWidths = cols.length
    ? (visCols ?? Array.from({ length: colCount }, (_, c) => c)).map((c) => {
        const col = cols[range.s.c + c]
        return col?.wpx || (col?.wch ? Math.round(col.wch * 7 + 5) : 100)
      })
    : undefined

  // Merges: relative to the range, then remapped onto the visible grid.
  const rawMerges: Array<{ r: number; c: number; rows: number; cols: number }> = (ws['!merges'] ?? []).map((m: any) => ({
    r: m.s.r - range.s.r,
    c: m.s.c - range.s.c,
    rows: m.e.r - m.s.r + 1,
    cols: m.e.c - m.s.c + 1,
  }))
  let colBefore: Int32Array | undefined
  if (visCols) {
    colBefore = new Int32Array(colCount + 1)
    let v = 0
    for (let c = 0; c < colCount; c++) {
      colBefore[c] = v
      if (v < visCols.length && visCols[v] === c) v++
    }
    colBefore[colCount] = v
  }
  // Merged regions whose anchor cell is hidden: the value shows in the first visible cell.
  const anchorFix = new Map<number, Array<{ vc: number; addr: string }>>()
  let merges = rawMerges
  if (visCols || visRows) {
    merges = []
    for (const m of rawMerges) {
      const r0 = Math.max(0, m.r)
      const c0 = Math.max(0, m.c)
      const r1 = Math.min(rowCount, m.r + m.rows)
      const c1 = Math.min(colCount, m.c + m.cols)
      if (r0 >= r1 || c0 >= c1) continue
      const vRows = (rowBefore ? rowBefore[r1]! - rowBefore[r0]! : r1 - r0)
      const vCols = (colBefore ? colBefore[c1]! - colBefore[c0]! : c1 - c0)
      if (vRows <= 0 || vCols <= 0) continue
      const vr = rowBefore ? rowBefore[r0]! : r0
      const vc = colBefore ? colBefore[c0]! : c0
      merges.push({ r: vr, c: vc, rows: vRows, cols: vCols })
      const anchorHidden =
        (rowBefore ? rowBefore[m.r + 1]! === rowBefore[m.r]! : false) ||
        (visCols ? colBefore![m.c + 1]! === colBefore![m.c]! : false)
      if (m.r >= 0 && m.c >= 0 && anchorHidden) {
        const list = anchorFix.get(vr) ?? []
        list.push({ vc, addr: XLSX.utils.encode_cell({ r: range.s.r + m.r, c: range.s.c + m.c }) })
        anchorFix.set(vr, list)
      }
    }
  }

  const fetch = (r0: number, r1: number): string[][] =>
    XLSX.utils.sheet_to_json(ws, {
      header: 1,
      raw: false, // formatted text (number formats, dates)
      defval: '',
      blankrows: true,
      range: { s: { r: range.s.r + r0, c: range.s.c }, e: { r: range.s.r + r1 - 1, c: range.s.c + colCount - 1 } },
    }) as string[][]
  const pick = (row: string[]): string[] => (visCols ? visCols.map((c) => row[c] ?? '') : row)

  const source: TableSource = {
    rowCount: outRows,
    colCount: outCols,
    header,
    colWidths,
    merges,
    getRows(start, end) {
      end = Math.min(end, outRows)
      if (end <= start) return []
      let rows: string[][]
      if (!visRows) {
        rows = fetch(start, end).map(pick) // contiguous fast path
      } else {
        rows = []
        const first = visRows[start]!
        const last = visRows[end - 1]!
        if (last - first + 1 - (end - start) <= 1000) {
          // Few hidden rows inside: one decode, then drop the hidden ones.
          const span = fetch(first, last + 1)
          for (let v = start; v < end; v++) rows.push(pick(span[visRows[v]! - first] ?? []))
        } else {
          // Many hidden rows: decode each run of consecutive visible rows.
          let v = start
          while (v < end) {
            let w = v + 1
            while (w < end && visRows[w] === visRows[w - 1]! + 1) w++
            for (const row of fetch(visRows[v]!, visRows[w - 1]! + 1)) rows.push(pick(row))
            v = w
          }
        }
      }
      if (anchorFix.size) {
        for (let v = start; v < end; v++) {
          for (const f of anchorFix.get(v) ?? []) {
            const row = rows[v - start]
            if (row) row[f.vc] = XLSX.utils.format_cell(ws[f.addr]) ?? ''
          }
        }
      }
      return rows
    },
  }
  const hidden = hiddenRows + hiddenCols > 0 ? { rows: hiddenRows, cols: hiddenCols } : undefined
  return { source, truncated, hidden }
}

export const render: Renderer = async ({ container, bytes, options, warn }) => {
  const XLSX: any = await import('@e965/xlsx')
  const maxRows = options.xlsx?.maxRows ?? DEFAULT_MAX_ROWS
  assertOdsSize(XLSX, bytes)
  // sheetRows bounds parsing work/memory; `!fullref` still tells us the real size.
  let wb: any
  try {
    wb = XLSX.read(bytes, { type: 'array', sheetRows: maxRows + 1, cellStyles: true })
  } catch (e) {
    // SheetJS reports encrypted workbooks (e.g. password-protected .xls) as a plain Error.
    if (/password|encrypt/i.test(e instanceof Error ? e.message : String(e))) {
      throw new RenderError('This workbook is password-protected and cannot be opened in the browser.', 'OFFICE_ENCRYPTED', 'xlsx', {
        cause: e,
      })
    }
    throw e
  }
  const flags: Array<{ Hidden?: number }> = wb.Workbook?.Sheets ?? []
  const all: SheetInfo[] = (wb.SheetNames as string[]).map((name, i) => ({
    name,
    hidden: flags[i]?.Hidden ?? 0,
    ws: wb.Sheets[name],
  }))
  const sheets = options.xlsx?.showHiddenSheets ? all : all.filter((s) => !s.hidden)
  if (sheets.length === 0 && all.length > 0) sheets.push(...all) // everything hidden: show anyway

  const root = document.createElement('div')
  root.className = 'odv-xlsx'
  root.style.display = 'flex'
  root.style.flexDirection = 'column'
  root.style.height = '100%'

  // --- Sheet tab bar ---
  const tabs = document.createElement('div')
  tabs.className = 'odv-xlsx-tabs'
  tabs.setAttribute('role', 'tablist')
  tabs.style.display = 'flex'
  tabs.style.flexWrap = 'wrap'
  tabs.style.gap = '2px'
  tabs.style.borderBottom = '1px solid var(--odv-border, #d0d0d0)'
  tabs.style.padding = '4px 4px 0'
  tabs.style.flex = '0 0 auto'

  // --- Sheet content area ---
  const content = document.createElement('div')
  content.className = 'odv-xlsx-content'
  content.style.overflow = 'auto'
  content.style.flex = '1 1 auto'
  content.style.padding = '8px'

  const buttons: HTMLButtonElement[] = []
  let table: VirtualTable | undefined
  let activeSearch: SearchProvider | undefined
  let truncated: { rows: number; total: number } | undefined
  const warned = new Set<number>()
  const warnedHidden = new Set<number>()
  const showHidden = options.xlsx?.showHiddenCells === true
  let active = -1
  let activeSource: TableSource | undefined
  let activeCut: { rows: number; total: number } | undefined

  function showSheet(index: number): void {
    const sheet = sheets[index]
    if (!sheet || index === active) return
    active = index
    activeSearch?.clear()
    table?.destroy()
    content.replaceChildren()
    const { source, truncated: cut, hidden } = sheetSource(XLSX, sheet.ws, maxRows, showHidden)
    activeSource = source
    activeCut = cut
    table = createVirtualTable(content, source, { ariaLabel: sheet.name })
    activeSearch = createTableSearchProvider(source, table)
    if (hidden && !warnedHidden.has(index)) {
      warnedHidden.add(index)
      warn({
        code: 'xlsx/hidden-cells',
        message: `Sheet "${sheet.name}": ${hidden.rows} hidden row(s) and ${hidden.cols} hidden column(s) are not shown (xlsx.showHiddenCells).`,
        details: { sheet: sheet.name, ...hidden },
      })
    }
    if (cut) {
      truncated ??= cut
      const notice = document.createElement('div')
      notice.className = 'odv-table-notice'
      notice.setAttribute('role', 'note')
      notice.textContent = noticeText(cut)
      content.appendChild(notice)
      if (!warned.has(index)) {
        warned.add(index)
        warn({
          code: 'xlsx/truncated',
          message: `Sheet "${sheet.name}": showing the first ${cut.rows.toLocaleString()} of ${cut.total.toLocaleString()} rows (xlsx.maxRows).`,
          details: { sheet: sheet.name, ...cut },
        })
      }
    }
    buttons.forEach((b, i) => {
      const active = i === index
      b.setAttribute('aria-selected', String(active))
      b.style.background = active ? 'var(--odv-surface, #fff)' : 'var(--odv-surface-alt, #ececec)'
      b.style.fontWeight = active ? '600' : '400'
      b.style.borderBottomColor = active ? 'var(--odv-surface, #fff)' : 'var(--odv-border, #d0d0d0)'
    })
  }

  sheets.forEach((sheet, i) => {
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.setAttribute('role', 'tab')
    btn.textContent = sheet.name
    if (sheet.hidden) btn.title = 'Hidden sheet'
    btn.style.border = '1px solid var(--odv-border, #d0d0d0)'
    btn.style.color = 'var(--odv-fg, #1d1d1f)'
    btn.style.borderBottom = 'none'
    btn.style.borderRadius = '4px 4px 0 0'
    btn.style.padding = '4px 12px'
    btn.style.cursor = 'pointer'
    btn.style.background = 'var(--odv-surface-alt, #ececec)'
    btn.addEventListener('click', () => {
      showSheet(i)
      options.onNavigate?.(i + 1)
    })
    buttons.push(btn)
    tabs.appendChild(btn)
  })

  root.appendChild(tabs)
  root.appendChild(content)
  container.appendChild(root)

  // Detect truncation on every sheet up front (cheap: reads two range strings).
  for (const s of sheets) {
    const cut = sheetExtent(XLSX, s.ws, maxRows)?.truncated
    if (cut) {
      truncated = cut
      break
    }
  }
  if (sheets.length > 0) showSheet(0)

  // Search delegates to the active sheet (switch tabs to search another).
  // The table provider always says page 1; report the active sheet instead so
  // the viewer's page indicator doesn't jump back to sheet 1.
  const search: SearchProvider = {
    async search(q, o) {
      if (!activeSearch) return { query: q, total: 0, matches: [] }
      const page = active + 1
      const r = await activeSearch.search(q, o)
      return { ...r, matches: r.matches.map((m) => ({ ...m, page })) }
    },
    async select(i) {
      if (!activeSearch) return { page: 1 }
      const r = await activeSearch.select(i)
      return { ...r, page: active + 1 }
    },
    clear: () => activeSearch?.clear(),
  }

  /** One sheet as TSV, from the data (not the virtualized DOM), honouring hidden rows/columns. */
  async function sheetText(index: number, signal?: AbortSignal): Promise<string> {
    const sheet = sheets[index]
    if (!sheet) return ''
    const source = index === active && activeSource ? activeSource : sheetSource(XLSX, sheet.ws, maxRows, showHidden).source
    const CHUNK = 2000
    const parts: string[] = []
    for (let start = 0; start < source.rowCount; start += CHUNK) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
      parts.push(rowsToTsv(source.getRows(start, Math.min(source.rowCount, start + CHUNK)), source.colCount))
      // Let the page breathe between chunks of a big sheet.
      if (start + CHUNK < source.rowCount) await new Promise((r) => setTimeout(r))
    }
    return parts.join('\n')
  }

  return {
    type: 'xlsx',
    meta: { type: 'xlsx', pageCount: sheets.length, truncated },
    search,
    // A page is a sheet; the whole workbook lists each sheet under its name.
    async getText(page, signal) {
      if (page !== undefined) return sheetText(page - 1, signal)
      const parts: string[] = []
      for (let i = 0; i < sheets.length; i++) parts.push(`${sheets[i]!.name}\n${await sheetText(i, signal)}`)
      return joinPages(parts)
    },
    goToPage: (n) => showSheet(n - 1),
    getPrintHtml: () => (activeSource ? tablePrintHtml(activeSource, { notice: activeCut ? noticeText(activeCut) : undefined }) : ''),
    destroy() {
      activeSearch?.clear()
      table?.destroy()
      container.replaceChildren()
    },
  }
}
