/**
 * The spreadsheet engine: parses a workbook with SheetJS and answers questions about it.
 *
 * It runs in a Web Worker (`xlsx.worker.ts`) so that a big workbook never freezes the page, and on the
 * page itself when no worker can start (`engine.ts`). Nothing in here touches the DOM.
 *
 * Per sheet it builds a {@link Model}: the visible grid (hidden rows and columns left out), decoded on
 * demand with `sheet_to_json`. The page gets that grid as {@link RowChunk}s (see `protocol.ts`).
 */
import { RenderError } from '../../types'
import { rowsToTsv } from '../../text-extract'
import { scanSource } from '../../table/scan'
import { assertArchiveSafe } from '../../zip-guard'
import { assertOdsSize } from './ods'
import { createFillResolver } from './style'
import { createCellStyles, type SheetStyles, type XfStyle } from './cellstyle'
import { readFrozenPanes, type FrozenPane } from './frozen'
import { CELL_SEP, type CellDesc, type HostApi, type RowChunk, type SheetCellMatch, type SheetLayout } from './protocol'

/** Cells per chunk, about: a chunk is what one request moves and what one lookup decodes. */
const CHUNK_CELLS = 32_000
const MAX_CHUNK_ROWS = 1000

interface SheetInfo {
  name: string
  hidden: number
  ws: any
  pane?: FrozenPane
  /** Position in the workbook's sheet list (the shown sheets can be fewer). */
  index: number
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

interface Model {
  layout: SheetLayout
  getRows(start: number, end: number): string[][]
  chunk(n: number): RowChunk
  locate(row: number, col: number): { row: number; col: number } | undefined
}

interface ModelContext {
  fillOf: ReturnType<typeof createFillResolver>
  /** Fonts, alignment and wrap of this sheet's cells (zip workbooks only); rows from `endRow` (0-based, absolute) on are not read. */
  styles?: (endRow: number) => SheetStyles | undefined
  pane?: FrozenPane
}

/**
 * A lazily-decoded model of one worksheet (rows decoded on demand).
 * Unless `showHidden`, rows/columns flagged hidden in the workbook are left
 * out: `rowCount`/`colCount`/`merges` then describe the VISIBLE grid while the
 * header keeps the real column letters.
 */
function createModel(XLSX: any, ws: any, maxRows: number, showHidden: boolean, ctx: ModelContext): Model {
  const ext = sheetExtent(XLSX, ws, maxRows)
  if (!ext) {
    return {
      layout: { rowCount: 0, colCount: 1, header: ['A'], chunkRows: MAX_CHUNK_ROWS },
      getRows: () => [],
      chunk: (n) => ({ start: n * MAX_CHUNK_ROWS, count: 0, text: '', starts: new Uint32Array(1), descs: [] }),
      locate: () => undefined,
    }
  }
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
      const vRows = rowBefore ? rowBefore[r1]! - rowBefore[r0]! : r1 - r0
      const vCols = colBefore ? colBefore[c1]! - colBefore[c0]! : c1 - c0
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

  // Frozen panes count from sheet row 1 / column A; the table starts at the used range.
  const fzRowsRaw = Math.min(rowCount, Math.max(0, (ctx.pane?.rows ?? 0) - range.s.r))
  const fzColsRaw = Math.min(colCount, Math.max(0, (ctx.pane?.cols ?? 0) - range.s.c))
  const fzRows = allColsHidden ? 0 : rowBefore ? rowBefore[fzRowsRaw]! : fzRowsRaw
  const fzCols = colBefore ? colBefore[fzColsRaw]! : fzColsRaw
  const frozen = fzRows > 0 || fzCols > 0 ? { rows: fzRows, cols: fzCols } : undefined

  const getRows = (start: number, end: number): string[][] => {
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
  }

  // --- What each cell shows besides its text: fill, font and alignment (scanned on the first chunk), links.
  const styles = ctx.styles?.(range.s.r + rowCount)
  const absRow = (row: number): number => range.s.r + (visRows ? visRows[row]! : row)
  const absCol = (col: number): number => range.s.c + (visCols ? visCols[col]! : col)
  const chunkRows = Math.max(1, Math.min(MAX_CHUNK_ROWS, Math.floor(CHUNK_CELLS / Math.max(1, outCols))))
  const xfIds = new Map<XfStyle, number>()

  const chunk = (n: number): RowChunk => {
    const start = n * chunkRows
    const end = Math.min(outRows, start + chunkRows)
    const rows = start < end ? getRows(start, end) : []
    const count = rows.length
    const starts = new Uint32Array(count + 1)
    const parts: string[] = []
    let at = 0
    for (let i = 0; i < count; i++) {
      const cells = rows[i]!
      for (let c = 0; c < outCols; c++) {
        const v = cells[c]
        // A cell must never hold the separator; only the legacy binary formats can carry one.
        if (typeof v === 'string' && v.indexOf(CELL_SEP) >= 0) cells[c] = v.split(CELL_SEP).join(' ')
      }
      cells.length = outCols
      const line = cells.join(CELL_SEP)
      starts[i] = at
      at += line.length
      parts.push(line)
    }
    starts[count] = at
    const text = parts.join('')

    const descs: CellDesc[] = []
    const descIds = new Map<string, number>()
    let meta: Uint16Array | undefined
    let links: Array<number | string> | undefined
    for (let i = 0; i < count; i++) {
      const r = absRow(start + i)
      for (let c = 0; c < outCols; c++) {
        const cell = ws[`${header[c]}${r + 1}`]
        if (!cell) continue
        const fill = cell.s ? ctx.fillOf(cell.s) : undefined
        const xf = styles?.at(r, absCol(c))
        const align = cell.t === 'n' || cell.t === 'd' ? 'right' : cell.t === 'b' || cell.t === 'e' ? 'center' : undefined
        const target: unknown = cell.l?.Target
        if (typeof target === 'string') (links ??= []).push(i * outCols + c, target)
        if (!fill && !xf && !align) continue
        let xfId = 0
        if (xf) {
          xfId = xfIds.get(xf) ?? 0
          if (!xfId) xfIds.set(xf, (xfId = xfIds.size + 1))
        }
        const key = `${xfId}|${align ?? ''}|${fill?.bg ?? ''}|${fill?.color ?? ''}`
        let id = descIds.get(key)
        if (id === undefined) {
          descs.push({ ...(fill && { fill }), ...(xf && { xf }), ...(align && { align }) })
          descIds.set(key, (id = descs.length))
        }
        ;(meta ??= new Uint16Array(count * outCols))[i * outCols + c] = id
      }
    }
    return { start, count, text, starts, meta, descs, links }
  }

  const locate = (row: number, col: number): { row: number; col: number } | undefined => {
    if (outRows === 0 || outCols === 0) return undefined
    const r = Math.min(Math.max(0, row - range.s.r), rowCount)
    const c = Math.min(Math.max(0, col - range.s.c), colCount)
    return {
      row: Math.min(rowBefore ? rowBefore[r]! : r, outRows - 1),
      col: Math.min(colBefore ? colBefore[c]! : c, outCols - 1),
    }
  }

  const layout: SheetLayout = {
    rowCount: outRows,
    colCount: outCols,
    header,
    colWidths,
    merges,
    frozen,
    truncated,
    hidden: hiddenRows + hiddenCols > 0 ? { rows: hiddenRows, cols: hiddenCols } : undefined,
    chunkRows,
  }
  return { layout, getRows, chunk, locate }
}

/**
 * `load` hands the host SheetJS. The page passes a dynamic import (SheetJS is code-split and only fetched for
 * spreadsheets); the worker passes the module it imports statically, so `xlsx.worker.js` is one self-contained
 * chunk: a dynamic import inside it would make Vite 5-7 refuse to build it (it builds workers as an IIFE, which
 * cannot be code-split). Keep every `import('@e965/xlsx')` out of this file for that reason.
 */
export function createHost(load: () => Promise<any>): { api: HostApi; preload(): Promise<void> } {
  let XLSX: any
  let shown: SheetInfo[] = []
  let maxRows = 0
  let showHidden = false
  let ctxBase: { fillOf: ReturnType<typeof createFillResolver>; cellStyles: ReturnType<typeof createCellStyles> } | undefined
  const models = new Map<number, Model>()
  const cancelled = new Set<number>()

  const modelFor = (index: number): Model => {
    const hit = models.get(index)
    if (hit) return hit
    const sheet = shown[index]
    if (!sheet || !ctxBase) throw new Error(`xlsx: no sheet ${index}`)
    const { fillOf, cellStyles } = ctxBase
    const model = createModel(XLSX, sheet.ws, maxRows, showHidden, {
      fillOf,
      pane: sheet.pane,
      styles: (endRow) => cellStyles?.forSheet(sheet.index, endRow),
    })
    models.set(index, model)
    return model
  }

  const api: HostApi = {
    async open({ bytes, limits, maxRows: cap, showHiddenSheets, showHiddenCells }) {
      // The archive check inflates every part to count it, which takes a while on a big file: here, not on the page.
      await assertArchiveSafe(bytes, 'xlsx', limits)
      XLSX ??= await load()
      assertOdsSize(XLSX, bytes)
      maxRows = cap
      showHidden = showHiddenCells
      // sheetRows bounds parsing work/memory; `!fullref` still tells us the real size.
      let wb: any
      try {
        // bookFiles hands back the zip entries SheetJS already inflated (frozen panes are read from them).
        wb = XLSX.read(bytes, { type: 'array', sheetRows: cap + 1, cellStyles: true, bookFiles: true })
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
      const panes = readFrozenPanes(wb.files, wb.SheetNames)
      // Zip workbooks only: fonts and alignment live in xl/styles.xml. This keeps the worksheet parts until each sheet is scanned.
      const cellStyles = createCellStyles(wb.files, wb.SheetNames, wb.Themes)
      delete wb.files // the inflated archive is not needed once the pane tags are read
      delete wb.keys
      ctxBase = { fillOf: createFillResolver(wb.Themes), cellStyles }
      const all: SheetInfo[] = (wb.SheetNames as string[]).map((name, i) => ({
        name,
        index: i,
        hidden: flags[i]?.Hidden ?? 0,
        ws: wb.Sheets[name],
        pane: panes[i],
      }))
      shown = showHiddenSheets ? all : all.filter((s) => !s.hidden)
      if (shown.length === 0 && all.length > 0) shown = all.slice() // everything hidden: show anyway
      models.clear()
      // Truncation on every sheet is known up front (cheap: reads two range strings).
      let truncated: { rows: number; total: number } | undefined
      for (const s of shown) {
        truncated = sheetExtent(XLSX, s.ws, cap)?.truncated
        if (truncated) break
      }
      return { sheets: shown.map((s) => ({ name: s.name, hidden: !!s.hidden })), truncated }
    },
    async layout(sheet) {
      return modelFor(sheet).layout
    },
    async rows(sheet, chunk) {
      return modelFor(sheet).chunk(chunk)
    },
    async locate(sheet, row, col) {
      return modelFor(sheet).locate(row, col)
    },
    async text(sheet, start, end) {
      const model = modelFor(sheet)
      return rowsToTsv(model.getRows(start, end), model.layout.colCount)
    },
    async scan(id, query, options, limit) {
      const found: SheetCellMatch[] = []
      try {
        for (let sheet = 0; sheet < shown.length && found.length < limit; sheet++) {
          const model = modelFor(sheet)
          const cells = await scanSource(
            { rowCount: model.layout.rowCount, colCount: model.layout.colCount, header: model.layout.header, getRows: model.getRows },
            query,
            { ...options, header: false, limit: limit - found.length, cancelled: () => cancelled.has(id) }, // column letters are not content
          )
          if (cancelled.has(id)) return []
          for (const c of cells) found.push({ ...c, sheet })
          await new Promise((r) => setTimeout(r, 0))
          if (cancelled.has(id)) return []
        }
        return found
      } finally {
        cancelled.delete(id)
      }
    },
    async cancel(id) {
      cancelled.add(id)
    },
  }
  return { api, preload: async () => void (XLSX ??= await load()) }
}
