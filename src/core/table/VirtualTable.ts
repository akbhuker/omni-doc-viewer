import { ensureStyles } from '../styles'
import { rangeToClipboard, type CellRange } from './clipboard'

export type { CellRange } from './clipboard'

/** A hyperlink on a cell: an external `href` (already vetted by the source) or an opaque `internal` target. */
export interface CellLink {
  href?: string
  internal?: string
}

/** Optional per-cell presentation, computed lazily as rows render. */
export interface CellInfo {
  /** CSS colour of the cell fill. */
  bg?: string
  /** CSS text colour (set with `bg` so text stays readable on the fill). */
  color?: string
  align?: 'left' | 'right' | 'center'
  link?: CellLink
  bold?: boolean
  italic?: boolean
  underline?: 'single' | 'double'
  strike?: boolean
  /** Font size as a percentage of the table's text size. */
  size?: number
  /**
   * Wrap the text. The row height stays fixed, so a wrapped cell shows as many
   * lines as fit in the row (two) and ends in an ellipsis.
   */
  wrap?: boolean
  /** Vertical position when not centred. */
  valign?: 'top' | 'bottom'
  /** Indent levels (about one character each) on the side the text is aligned to. */
  indent?: number
}

/**
 * Text styling that survives outside the live grid (clipboard, print): the page there
 * is white, so `color` has been checked to be readable on white.
 */
export interface CellTextStyle {
  bold?: boolean
  italic?: boolean
  underline?: 'single' | 'double'
  strike?: boolean
  /** `#rrggbb` */
  color?: string
  align?: 'left' | 'center' | 'right'
}

export interface CellPos {
  row: number
  col: number
}

export interface TableSource {
  rowCount: number
  colCount: number
  header?: string[]
  /** Rows `[start, end)` as text cells. A source whose rows arrive late may return blank rows for those that have not. */
  getRows(start: number, end: number): string[][]
  /** Whether rows `[start, end)` are all really there (sources that fill in late only). Copy waits for them. */
  rowsReady?(start: number, end: number): boolean
  /** Resolves once rows `[start, end)` are there (sources that fill in late only). */
  ensureRows?(start: number, end: number): Promise<void>
  /** Column widths in px (optional; measured from the first rows otherwise). */
  colWidths?: number[]
  /**
   * Merged regions (0-based, relative to the data rows). Horizontal spans
   * render as `colspan`; vertical spans show their value in the anchor row.
   */
  merges?: Array<{ r: number; c: number; rows: number; cols: number }>
  /**
   * Leading rows / columns to keep in view while scrolling (frozen panes).
   * Ignored while they would take more than half of the viewport.
   */
  frozen?: { rows: number; cols: number }
  /** Fill, alignment and link of one cell (0-based, relative to the data rows). */
  getCellInfo?(row: number, col: number): CellInfo | undefined
  /** Text styling of one cell for the clipboard and print output (0-based, relative to the data rows). */
  getCellTextStyle?(row: number, col: number): CellTextStyle | undefined
}

export interface VirtualTableOptions {
  /** Fixed row height in px. Default 28. */
  rowHeight?: number
  /** Extra rows rendered above/below the viewport. Default 20. */
  overscan?: number
  /** Max column width when measuring. Default 400. */
  maxColWidth?: number
  ariaLabel?: string
  /** Called when a cell's internal link (`CellLink.internal`) is activated. */
  onInternalLink?(target: string, cell: CellPos): void
}

export interface VirtualTable {
  /** The scroll container (`.odv-table`). */
  el: HTMLElement
  /**
   * Height of something that sticks above the table in the scroll container
   * (e.g. a sheet tab bar). The header and frozen rows stick below it, and
   * scrolling a cell into view keeps it clear of it. Only matters when an
   * ancestor scrolls the table; a self-scrolling table is unaffected.
   */
  setStickyInset(px: number): void
  /** Re-render the current window (e.g. after the source changed). */
  refresh(): void
  /** Scroll so that `row` (0-based) is in view, then render. */
  scrollToRow(row: number): void
  /** Currently rendered row range `[start, end)`. */
  renderedRange(): [number, number]
  /** The selected range and its active cell, or null. */
  getSelection(): { anchor: CellPos; focus: CellPos; range: CellRange } | null
  /** Select `anchor` (the active cell), or the range from it to `focus`; scrolls it into view. */
  select(anchor: CellPos, focus?: CellPos): void
  clearSelection(): void
  /** The selected cells, read from the source data, as TSV and an HTML table. */
  selectionData(): { text: string; html: string } | null
  /** Called after each window render (highlighting, tests). */
  onRender(listener: () => void): () => void
  destroy(): void
}

const TABLE_CSS = `
.odv-table{position:relative;overflow:auto;max-width:100%;max-height:var(--odv-table-max-height,none);
  color:var(--odv-fg,#1d1d1f);font:13px/1.5 var(--odv-font,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif)}
.odv-table table{border-collapse:separate;border-spacing:0;table-layout:fixed;min-width:100%;outline:none}
.odv-table table:focus-visible{outline:2px solid var(--odv-accent,#3b82f6);outline-offset:-2px}
.odv-table th,.odv-table td{box-sizing:border-box;border-right:1px solid var(--odv-border,#e2e5ea);border-bottom:1px solid var(--odv-border,#e2e5ea);
  padding:0 10px;text-align:left;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;vertical-align:middle}
.odv-table th:first-child,.odv-table td:first-child{border-left:1px solid var(--odv-border,#e2e5ea)}
.odv-table thead th{position:sticky;top:0;background:var(--odv-surface-alt,#f6f8fa);font-weight:600;z-index:3;
  border-top:1px solid var(--odv-border,#e2e5ea)}
.odv-table tbody tr[data-row] td{background:var(--odv-surface,#fff);user-select:none;-webkit-user-select:none}
.odv-table tbody tr.odv-alt td{background:var(--odv-surface-alt,#fbfcfd)}
.odv-table tr.odv-table-spacer td{border:0;padding:0;background:transparent}
.odv-table td.odv-num{text-align:right}
.odv-table td.odv-ctr{text-align:center}
.odv-table td.odv-left{text-align:left}
.odv-table td.odv-b{font-weight:700}
.odv-table td.odv-i{font-style:italic}
.odv-table td.odv-u{text-decoration:underline}
.odv-table td.odv-uu{text-decoration:underline double}
.odv-table td.odv-s{text-decoration:line-through}
.odv-table td.odv-u.odv-s{text-decoration:underline line-through}
.odv-table td.odv-uu.odv-s{text-decoration:underline line-through double}
.odv-table td.odv-top{vertical-align:top}
.odv-table td.odv-bottom{vertical-align:bottom}
.odv-table td .odv-wrap{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;line-clamp:2;overflow:hidden;
  white-space:normal;overflow-wrap:anywhere;line-height:1;max-height:26px;text-align:inherit}
.odv-table td a{color:var(--odv-link,#0563c1);text-decoration:underline;cursor:pointer}
.odv-table td.odv-filled a{color:inherit}
.odv-table td.odv-sel{box-shadow:inset 0 0 0 9999px var(--odv-selection,rgba(59,130,246,.3))}
.odv-table td.odv-active{outline:2px solid var(--odv-accent,#2563eb);outline-offset:-2px}
.odv-table td.odv-fz-r,.odv-table td.odv-fz-c,.odv-table th.odv-fz-c{position:sticky}
.odv-table td.odv-fz-r,.odv-table td.odv-fz-c{z-index:2}
.odv-table td.odv-fz-r.odv-fz-c{z-index:3}
.odv-table thead th.odv-fz-c{z-index:4}
.odv-table td.odv-fz-bottom{border-bottom:2px solid var(--odv-fz-divider,#8d939c)}
.odv-table td.odv-fz-right,.odv-table th.odv-fz-right{border-right:2px solid var(--odv-fz-divider,#8d939c)}
.odv-table-notice{padding:6px 10px;font:12px/1.4 var(--odv-font,system-ui,sans-serif);color:var(--odv-fg-muted,#6b6b70);
  background:var(--odv-surface-alt,#f6f8fa);border:1px solid var(--odv-border,#e2e5ea);border-top:0}
`

/**
 * Horizontal merges as lookups keyed `"row:col"`: `spanAt` gives an anchor's
 * colspan, `covered` the cells swallowed by a span (not rendered).
 */
export function buildMergeMaps(merges: TableSource['merges']): { spanAt: Map<string, number>; covered: Set<string> } {
  const spanAt = new Map<string, number>()
  const covered = new Set<string>()
  for (const m of merges ?? []) {
    if (m.cols <= 1) continue
    for (let r = m.r; r < m.r + m.rows; r++) {
      spanAt.set(`${r}:${m.c}`, m.cols)
      for (let c = m.c + 1; c < m.c + m.cols; c++) covered.add(`${r}:${c}`)
    }
  }
  return { spanAt, covered }
}

/** Nearest scrollable ancestor, or null. */
export function scrollParent(el: HTMLElement): HTMLElement | null {
  let p = el.parentElement
  while (p) {
    const oy = getComputedStyle(p).overflowY
    if (oy === 'auto' || oy === 'scroll') return p
    p = p.parentElement
  }
  return null
}

/** Estimate column widths (px) from the header and the first rows. */
function measureColumns(source: TableSource, maxColWidth: number): number[] {
  const sample = source.getRows(0, Math.min(source.rowCount, 100))
  const widths: number[] = []
  let ctx: CanvasRenderingContext2D | null = null
  try {
    ctx = document.createElement('canvas').getContext('2d')
    if (ctx) ctx.font = '13px system-ui, sans-serif'
  } catch {
    ctx = null
  }
  const measure = (s: string): number => {
    try {
      const w = ctx?.measureText?.(s)?.width
      if (typeof w === 'number' && w > 0) return w
    } catch {
      /* no canvas text metrics (happy-dom) */
    }
    return s.length * 7
  }
  for (let c = 0; c < source.colCount; c++) {
    let w = measure(source.header?.[c] ?? '') + 20
    for (const row of sample) w = Math.max(w, measure(row[c] ?? '') + 20)
    widths.push(Math.min(maxColWidth, Math.max(60, Math.ceil(w))))
  }
  return widths
}

/** More than this share of the viewport taken by frozen panes: they are ignored. */
const MAX_FROZEN_SHARE = 0.5

let tableUid = 0

/**
 * A windowed HTML table: only the rows near the viewport exist in the DOM,
 * with spacer rows keeping the scrollbar honest and a sticky header. Works
 * whether the table itself scrolls (capped height) or an ancestor does.
 *
 * Also a light grid: click / Shift+click / drag selects cells, the arrow keys
 * move the active cell, Ctrl/Cmd+A selects everything and Ctrl/Cmd+C copies the
 * selection (read from the source data, not the DOM) as TSV and HTML.
 */
export function createVirtualTable(host: HTMLElement, source: TableSource, opts: VirtualTableOptions = {}): VirtualTable {
  const rowHeight = opts.rowHeight ?? 28
  const overscan = opts.overscan ?? 20
  ensureStyles('odv-table-styles', TABLE_CSS)
  const uid = ++tableUid

  const scroller = document.createElement('div')
  scroller.className = 'odv-table'
  if (opts.ariaLabel) scroller.setAttribute('aria-label', opts.ariaLabel)
  const table = document.createElement('table')
  table.setAttribute('role', 'grid')
  table.tabIndex = 0
  table.setAttribute('aria-multiselectable', 'true')
  table.setAttribute('aria-rowcount', String(source.rowCount + (source.header ? 1 : 0)))
  table.setAttribute('aria-colcount', String(source.colCount))
  if (opts.ariaLabel) table.setAttribute('aria-label', opts.ariaLabel)
  const colgroup = document.createElement('colgroup')
  const thead = document.createElement('thead')
  const tbody = document.createElement('tbody')
  table.append(colgroup, thead, tbody)
  scroller.appendChild(table)
  host.appendChild(scroller)

  const widths = source.colWidths ?? measureColumns(source, opts.maxColWidth ?? 400)
  for (let c = 0; c < source.colCount; c++) {
    const col = document.createElement('col')
    col.style.width = `${widths[c] ?? 120}px`
    colgroup.appendChild(col)
  }
  const headerH = source.header ? rowHeight : 0
  const ths: HTMLTableCellElement[] = []
  if (source.header) {
    const tr = document.createElement('tr')
    tr.setAttribute('aria-rowindex', '1')
    for (let c = 0; c < source.colCount; c++) {
      const th = document.createElement('th')
      th.scope = 'col'
      th.dataset.col = String(c)
      th.textContent = source.header[c] ?? ''
      th.style.height = `${rowHeight}px`
      tr.appendChild(th)
      ths.push(th)
    }
    thead.appendChild(tr)
  }

  // Horizontal merges: anchor → colspan, covered cells skipped.
  const { spanAt, covered } = buildMergeMaps(source.merges)

  const listeners = new Set<() => void>()
  let range: [number, number] = [0, 0]
  let raf: number | undefined
  let destroyed = false
  const ancestor = scrollParent(host)
  // Sticky header and frozen panes stick to the nearest scroll container. A table that
  // grows to its full height (an ancestor scrolls it) must not be one itself, or nothing
  // would ever stick: it then lets the ancestor scroll both axes ("flow" mode).
  let flow = false
  // Sticky offsets are measured from inside the scroll container's padding; in flow
  // mode cancel that padding so the header sits flush with the container's edge.
  let stickTop = 0
  let stickLeft = 0
  let inset = 0 // height of a sticky bar above the table (flow mode)

  /** Where the viewport sits relative to the table body, in px. */
  function viewport(): { top: number; height: number } {
    // Own scrolling (capped height) …
    if (scroller.scrollTop > 0 || scroller.scrollHeight > scroller.clientHeight + 1) {
      return { top: scroller.scrollTop, height: scroller.clientHeight || 600 }
    }
    // … or an ancestor / the window scrolls past us.
    const rect = scroller.getBoundingClientRect()
    const viewTop = ancestor ? ancestor.getBoundingClientRect().top : 0
    const viewHeight = ancestor ? ancestor.clientHeight : typeof window !== 'undefined' ? window.innerHeight : 600
    return { top: Math.max(0, viewTop - rect.top), height: viewHeight || 600 }
  }

  // --- Frozen panes -----------------------------------------------------------

  const frozenWanted = source.frozen && (source.frozen.rows > 0 || source.frozen.cols > 0) ? source.frozen : undefined
  let fzRows = -1 // -1: not evaluated yet
  let fzCols = -1
  let fzLefts: number[] = []

  let stickLeftEdge = 0
  /** scrollIntoView keeps cells clear of what sticks (the scroll container is the table, or the ancestor in flow mode). */
  function applyScrollPadding(): void {
    const pad = flow && ancestor ? ancestor : scroller
    const topInset = flow ? inset : 0
    pad.style.scrollPaddingLeft = fzCols > 0 ? `${stickLeftEdge}px` : ''
    pad.style.scrollPaddingTop = fzRows > 0 || headerH || topInset ? `${topInset + headerH + Math.max(0, fzRows) * rowHeight}px` : ''
  }

  /** Re-evaluate which frozen panes fit the viewport and restyle the header to match. */
  function syncFrozen(viewHeight: number): void {
    let rows = 0
    let cols = 0
    if (frozenWanted) {
      rows = Math.min(frozenWanted.rows, source.rowCount)
      cols = Math.min(frozenWanted.cols, source.colCount)
      if (rows > 0 && headerH + rows * rowHeight > viewHeight * MAX_FROZEN_SHARE) rows = 0
      if (cols > 0) {
        let w = 0
        for (let c = 0; c < cols; c++) w += widths[c] ?? 120
        const viewWidth = scroller.clientWidth || ancestor?.clientWidth || (typeof window !== 'undefined' ? window.innerWidth : 0)
        if (viewWidth > 0 && w > viewWidth * MAX_FROZEN_SHARE) cols = 0
      }
    }
    if (rows === fzRows && cols === fzCols) return
    fzRows = rows
    fzCols = cols
    fzLefts = []
    let left = 0
    for (let c = 0; c < cols; c++) {
      fzLefts.push(left)
      left += widths[c] ?? 120
    }
    // Sticky columns need exact column offsets: no stretching to fill the width.
    table.style.minWidth = cols > 0 ? '0' : ''
    table.style.width = cols > 0 ? `${widths.slice(0, source.colCount).reduce((a, b) => a + b, 0)}px` : ''
    stickLeftEdge = left
    applyScrollPadding()
    ths.forEach((th, c) => {
      const frozen = c < cols
      th.classList.toggle('odv-fz-c', frozen)
      th.classList.toggle('odv-fz-right', frozen && c === cols - 1)
      th.style.left = frozen ? `${stickLeft + fzLefts[c]!}px` : ''
    })
  }

  // --- Cells ---------------------------------------------------------------------

  function fillCell(td: HTMLTableCellElement, text: string, info: CellInfo | undefined): void {
    const link = info?.link
    // Wrapped text sits in a box clipped to the row height (a table cell would grow with its text).
    const holder: HTMLElement = info?.wrap ? td.appendChild(document.createElement('div')) : td
    if (holder !== td) holder.className = 'odv-wrap'
    if (link && text) {
      const a = document.createElement('a')
      a.textContent = text
      if (link.href) {
        a.href = link.href
        a.target = '_blank'
        a.rel = 'noopener noreferrer'
      } else if (link.internal !== undefined) {
        a.dataset.odvInternal = link.internal
        a.setAttribute('role', 'link')
      }
      holder.appendChild(a)
    } else {
      holder.textContent = text
    }
    if (!info) return
    const classes: string[] = []
    if (info.align === 'right') classes.push('odv-num')
    else if (info.align === 'center') classes.push('odv-ctr')
    else if (info.align === 'left') classes.push('odv-left')
    if (info.bg) {
      td.style.backgroundColor = info.bg
      classes.push('odv-filled')
    }
    if (info.color) td.style.color = info.color
    if (info.bold) classes.push('odv-b')
    if (info.italic) classes.push('odv-i')
    if (info.underline) classes.push(info.underline === 'double' ? 'odv-uu' : 'odv-u')
    if (info.strike) classes.push('odv-s')
    if (info.valign) classes.push(info.valign === 'top' ? 'odv-top' : 'odv-bottom')
    if (info.size) td.style.fontSize = `${info.size}%`
    if (info.indent) {
      const px = `${10 + info.indent * 9}px`
      if (info.align === 'right') td.style.paddingRight = px
      else td.style.paddingLeft = px
    }
    if (classes.length) td.className = classes.join(' ')
  }

  function buildRow(rowIndex: number, cells: string[]): HTMLTableRowElement {
    const tr = document.createElement('tr')
    tr.dataset.row = String(rowIndex)
    tr.style.height = `${rowHeight}px`
    tr.setAttribute('aria-rowindex', String(rowIndex + 1 + (source.header ? 1 : 0)))
    if (rowIndex & 1) tr.className = 'odv-alt'
    const frozenRow = rowIndex < fzRows
    const top = frozenRow ? `${stickTop + inset + headerH + rowIndex * rowHeight}px` : ''
    for (let c = 0; c < source.colCount; c++) {
      if (covered.has(`${rowIndex}:${c}`)) continue
      const td = document.createElement('td')
      td.dataset.col = String(c)
      const span = spanAt.get(`${rowIndex}:${c}`)
      if (span) td.colSpan = span
      fillCell(td, cells[c] ?? '', source.getCellInfo?.(rowIndex, c))
      if (frozenRow || c < fzCols) {
        td.classList.add(...(frozenRow ? ['odv-fz-r'] : []), ...(c < fzCols ? ['odv-fz-c'] : []))
        if (frozenRow) {
          td.style.top = top
          if (rowIndex === fzRows - 1) td.classList.add('odv-fz-bottom')
        }
        if (c < fzCols) {
          td.style.left = `${stickLeft + fzLefts[c]!}px`
          if (c === fzCols - 1) td.classList.add('odv-fz-right')
        }
      }
      tr.appendChild(td)
    }
    return tr
  }

  function spacer(px: number): HTMLTableRowElement {
    const tr = document.createElement('tr')
    tr.className = 'odv-table-spacer'
    tr.setAttribute('aria-hidden', 'true')
    const td = document.createElement('td')
    td.colSpan = Math.max(1, source.colCount)
    td.style.height = `${px}px`
    tr.appendChild(td)
    return tr
  }

  function render(): void {
    if (destroyed) return
    const { top, height } = viewport()
    syncFrozen(height)
    let first = Math.max(0, Math.floor((top - headerH) / rowHeight) - overscan)
    const count = Math.ceil(height / rowHeight) + overscan * 2
    let last = Math.min(source.rowCount, first + count)
    // The frozen rows are always in the DOM; once the window is next to them, one run covers both.
    if (first <= fzRows) {
      first = 0
      last = Math.max(last, Math.min(fzRows, source.rowCount))
    }
    range = [first, last]

    const frag = document.createDocumentFragment()
    if (first > 0) {
      if (fzRows > 0) source.getRows(0, fzRows).forEach((cells, i) => frag.appendChild(buildRow(i, cells)))
      frag.appendChild(spacer((first - fzRows) * rowHeight))
    }
    source.getRows(first, last).forEach((cells, i) => frag.appendChild(buildRow(first + i, cells)))
    if (last < source.rowCount) frag.appendChild(spacer((source.rowCount - last) * rowHeight))
    tbody.replaceChildren(frag)
    paintSelection()
    for (const l of listeners) l()
  }

  const schedule = (): void => {
    if (raf !== undefined) return
    raf = requestAnimationFrame(() => {
      raf = undefined
      render()
    })
  }
  scroller.addEventListener('scroll', schedule, { passive: true })
  const outer: EventTarget | null = ancestor ?? (typeof window !== 'undefined' ? window : null)
  outer?.addEventListener('scroll', schedule, { passive: true })
  const resizeObserver = typeof ResizeObserver === 'function' && frozenWanted ? new ResizeObserver(schedule) : undefined
  resizeObserver?.observe(scroller)

  function scrollToRow(row: number): void {
    const y = headerH + Math.max(0, row) * rowHeight
    const { height } = viewport()
    const target = Math.max(0, y - Math.max(0, height / 2 - rowHeight))
    if (scroller.scrollHeight > scroller.clientHeight + 1 || !ancestor) scroller.scrollTop = target
    else ancestor.scrollTop += scroller.getBoundingClientRect().top - ancestor.getBoundingClientRect().top + target
    render()
  }

  // --- Selection -------------------------------------------------------------------

  let anchor: CellPos | null = null // the active cell
  let focus: CellPos | null = null // the other corner of the range
  let activeEl: HTMLElement | null = null
  const idOf = (r: number, c: number): string => `odv-cell-${uid}-${r}-${c}`

  const selRange = (): CellRange | null =>
    anchor && focus
      ? {
          r0: Math.min(anchor.row, focus.row),
          c0: Math.min(anchor.col, focus.col),
          r1: Math.max(anchor.row, focus.row),
          c1: Math.max(anchor.col, focus.col),
        }
      : null

  /** Mark the rendered cells that are selected (and the active one). */
  function paintSelection(): void {
    const rg = selRange()
    activeEl?.removeAttribute('id')
    activeEl = null
    table.removeAttribute('aria-activedescendant')
    for (const tr of tbody.children) {
      const row = Number((tr as HTMLElement).dataset.row)
      if (Number.isNaN(row)) continue
      const rowIn = rg !== null && row >= rg.r0 && row <= rg.r1
      if (!rowIn && !(tr as HTMLElement).dataset.sel) continue
      ;(tr as HTMLElement).dataset.sel = rowIn ? '1' : ''
      for (const td of tr.children as HTMLCollectionOf<HTMLElement>) {
        const col = Number(td.dataset.col)
        // A merged cell counts as selected when any column it spans is.
        const span = (td as HTMLTableCellElement).colSpan || 1
        const inSel = rowIn && col <= rg!.c1 && col + span - 1 >= rg!.c0
        td.classList.toggle('odv-sel', inSel)
        if (inSel) td.setAttribute('aria-selected', 'true')
        else td.removeAttribute('aria-selected')
        const isActive = anchor !== null && row === anchor.row && col === anchor.col
        td.classList.toggle('odv-active', isActive)
        if (isActive) {
          td.id = idOf(row, col)
          activeEl = td
          table.setAttribute('aria-activedescendant', td.id)
        }
      }
    }
  }

  function cellAt(row: number, col: number): HTMLElement | null {
    for (const tr of tbody.children) {
      if ((tr as HTMLElement).dataset.row !== String(row)) continue
      for (const td of tr.children as HTMLCollectionOf<HTMLElement>) if (td.dataset.col === String(col)) return td
    }
    return null
  }

  /** Bring a cell into view: render its row first if it is outside the window. */
  function reveal(pos: CellPos): void {
    if (pos.row >= fzRows && (pos.row < range[0] || pos.row >= range[1])) scrollToRow(pos.row)
    ;(cellAt(pos.row, pos.col) as HTMLElement | null)?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }

  const inBounds = (p: CellPos): CellPos => ({
    row: Math.min(Math.max(0, p.row), Math.max(0, source.rowCount - 1)),
    col: Math.min(Math.max(0, p.col), Math.max(0, source.colCount - 1)),
  })

  function setSelection(a: CellPos | null, f: CellPos | null, scroll: CellPos | 'none' = 'none'): void {
    if (source.rowCount === 0 || source.colCount === 0) a = f = null
    anchor = a ? inBounds(a) : null
    focus = f ? inBounds(f) : anchor
    if (!anchor) focus = null
    paintSelection()
    if (scroll !== 'none') reveal(scroll)
  }

  /** The anchor/focus cell under a pointer event target, or null. */
  function cellFromTarget(target: EventTarget | null): CellPos | null {
    const td = (target as Element | null)?.closest?.('td[data-col]') as HTMLElement | null | undefined
    const tr = td?.parentElement
    if (!td || !tr || tr.dataset.row === undefined) return null
    return { row: Number(tr.dataset.row), col: Number(td.dataset.col) }
  }

  let dragging = false
  function onMouseDown(e: MouseEvent): void {
    if (e.button !== 0) return
    const pos = cellFromTarget(e.target)
    if (!pos) return
    table.focus({ preventScroll: true }) // keys and copy go to the grid
    if (e.shiftKey && anchor) setSelection(anchor, pos)
    else setSelection(pos, pos)
    dragging = true
    document.addEventListener('mousemove', onMouseMove)
    document.addEventListener('mouseup', onMouseUp)
  }
  function onMouseMove(e: MouseEvent): void {
    if (!dragging) return
    if (e.buttons === 0) return onMouseUp()
    const pos = cellFromTarget(e.target)
    if (pos && anchor && (pos.row !== focus?.row || pos.col !== focus?.col)) setSelection(anchor, pos)
  }
  function onMouseUp(): void {
    dragging = false
    document.removeEventListener('mousemove', onMouseMove)
    document.removeEventListener('mouseup', onMouseUp)
  }

  /** Step one column left/right, hopping over cells swallowed by a merge. */
  function stepCol(row: number, col: number, dc: number): number {
    let c = col + dc
    while (c >= 0 && c < source.colCount && covered.has(`${row}:${c}`)) c += dc
    return c < 0 || c >= source.colCount ? col : c
  }

  function onKeyDown(e: KeyboardEvent): void {
    if (e.altKey || e.target !== table) return
    const mod = e.ctrlKey || e.metaKey
    const key = e.key
    const handled = (): void => {
      e.preventDefault()
      e.stopPropagation()
    }
    if (mod && (key === 'a' || key === 'A')) {
      if (source.rowCount === 0 || source.colCount === 0) return
      handled()
      setSelection(anchor ?? { row: 0, col: 0 }, { row: source.rowCount - 1, col: source.colCount - 1 })
      return
    }
    if (key === 'Escape') {
      if (!anchor) return // not ours: the viewer may use it
      handled()
      setSelection(null, null)
      return
    }
    if (key === 'Enter' && anchor && !mod) {
      const link = cellAt(anchor.row, anchor.col)?.querySelector('a')
      if (link) {
        handled()
        link.click()
      }
      return
    }
    const dir =
      key === 'ArrowUp' ? [-1, 0] : key === 'ArrowDown' ? [1, 0] : key === 'ArrowLeft' ? [0, -1] : key === 'ArrowRight' ? [0, 1] : null
    if (!dir) return
    handled()
    if (source.rowCount === 0 || source.colCount === 0) return
    const [dr, dc] = dir as [number, number]
    // Plain arrows move the active cell; Shift+arrows stretch the range from it.
    const from = (e.shiftKey ? focus : anchor) ?? { row: 0, col: 0 }
    let row = from.row
    let col = from.col
    if (!anchor) {
      setSelection(from, from, from) // first press just lands on the first cell
      return
    }
    if (mod) {
      if (dr) row = dr < 0 ? 0 : source.rowCount - 1
      if (dc) col = dc < 0 ? 0 : source.colCount - 1
    } else {
      row = Math.min(Math.max(0, row + dr), source.rowCount - 1)
      if (dc) col = stepCol(row, col, dc)
    }
    const next = { row, col }
    if (e.shiftKey) setSelection(anchor, next, next)
    else setSelection(next, next, next)
  }

  function selectionData(): { text: string; html: string } | null {
    const rg = selRange()
    return rg ? rangeToClipboard(source, rg) : null
  }

  function onCopy(e: ClipboardEvent): void {
    const rg = selRange()
    if (rg && source.rowsReady && source.ensureRows && !source.rowsReady(rg.r0, rg.r1 + 1)) {
      // Some of the selected rows are still on their way: copy once they are here (async clipboard).
      e.preventDefault()
      void source
        .ensureRows(rg.r0, rg.r1 + 1)
        .then(() => {
          const late = selectionData()
          if (late && !destroyed) return writeClipboard(late)
        })
        .catch(() => undefined)
      return
    }
    const data = selectionData()
    if (!data || !e.clipboardData) return
    e.clipboardData.setData('text/plain', data.text)
    e.clipboardData.setData('text/html', data.html)
    e.preventDefault()
  }

  async function writeClipboard(data: { text: string; html: string }): Promise<void> {
    const clipboard = navigator.clipboard
    if (!clipboard) return
    if (typeof ClipboardItem === 'function' && clipboard.write) {
      await clipboard.write([
        new ClipboardItem({ 'text/plain': new Blob([data.text], { type: 'text/plain' }), 'text/html': new Blob([data.html], { type: 'text/html' }) }),
      ])
    } else {
      await clipboard.writeText(data.text)
    }
  }

  function onClick(e: MouseEvent): void {
    const a = (e.target as Element | null)?.closest?.('a[data-odv-internal]') as HTMLElement | null | undefined
    if (!a) return
    e.preventDefault()
    const pos = cellFromTarget(a)
    if (pos) opts.onInternalLink?.(a.dataset.odvInternal ?? '', pos)
  }

  table.addEventListener('mousedown', onMouseDown)
  table.addEventListener('keydown', onKeyDown)
  table.addEventListener('copy', onCopy)
  table.addEventListener('click', onClick)
  // A full-height placeholder lets the first render tell a bounded (self-scrolling) table from a growing one.
  if (source.rowCount > 0) tbody.appendChild(spacer(source.rowCount * rowHeight))
  if (ancestor && scroller.clientHeight > 0 && scroller.scrollHeight <= scroller.clientHeight + 1) {
    flow = true
    scroller.style.overflow = 'visible'
    const pad = getComputedStyle(ancestor)
    stickTop = -(parseFloat(pad.paddingTop) || 0)
    stickLeft = -(parseFloat(pad.paddingLeft) || 0)
    if (stickTop) for (const th of ths) th.style.top = `${stickTop}px`
    applyScrollPadding()
  }
  render()

  return {
    el: scroller,
    refresh: render,
    scrollToRow,
    renderedRange: () => range,
    setStickyInset(px) {
      const next = flow ? Math.max(0, Math.round(px)) : 0
      if (next === inset) return
      inset = next
      for (const th of ths) th.style.top = `${stickTop + inset}px`
      applyScrollPadding()
      render()
    },
    getSelection() {
      const rg = selRange()
      return rg && anchor && focus ? { anchor: { ...anchor }, focus: { ...focus }, range: rg } : null
    },
    select(a, f) {
      setSelection(a, f ?? a, a)
    },
    clearSelection: () => setSelection(null, null),
    selectionData,
    onRender(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    destroy() {
      destroyed = true
      if (raf !== undefined) cancelAnimationFrame(raf)
      onMouseUp()
      resizeObserver?.disconnect()
      if (flow && ancestor) {
        ancestor.style.scrollPaddingTop = ''
        ancestor.style.scrollPaddingLeft = ''
      }
      scroller.removeEventListener('scroll', schedule)
      outer?.removeEventListener('scroll', schedule)
      listeners.clear()
      scroller.remove()
    },
  }
}
