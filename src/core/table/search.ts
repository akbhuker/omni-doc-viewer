import type { SearchMatch, SearchOptions, SearchProvider, SearchResult } from '../types'
import { createHighlighter, type HighlightTarget } from '../search/highlight'
import { buildIndex, findMatches, type IndexMatch } from '../search/text-index'
import type { TableSource, VirtualTable } from './VirtualTable'

export interface CellMatch {
  row: number // -1 = header
  col: number
  match: IndexMatch
}

export interface ScanOptions extends SearchOptions {
  /** Also search the header row (matches report `row: -1`). Default true. */
  header?: boolean
  /** Stop after this many matches. Default unlimited. */
  limit?: number
  /** Return early (with what was found) once this returns true. */
  cancelled?: () => boolean
}

/**
 * Every match of `query` in the source DATA (not the rendered window), in
 * reading order. Scans in chunks and yields between them so the UI stays
 * responsive on big sheets.
 */
export async function scanSource(source: TableSource, query: string, o: ScanOptions = {}): Promise<CellMatch[]> {
  const matches: CellMatch[] = []
  const limit = o.limit ?? Infinity
  const scan = (row: number, cells: string[]): void => {
    for (let col = 0; col < cells.length && matches.length < limit; col++) {
      const text = cells[col]
      if (!text) continue
      for (const match of findMatches(buildIndex([text]), query, o)) {
        if (matches.length >= limit) break
        matches.push({ row, col, match })
      }
    }
  }
  if (source.header && o.header !== false) scan(-1, source.header)
  const CHUNK = 5000
  for (let start = 0; start < source.rowCount && matches.length < limit; start += CHUNK) {
    if (o.cancelled?.() || o.signal?.aborted) break
    const rows = source.getRows(start, Math.min(source.rowCount, start + CHUNK))
    rows.forEach((cells, i) => scan(start + i, cells))
    if (start + CHUNK < source.rowCount) await new Promise((r) => setTimeout(r, 0)) // keep the UI responsive
  }
  return matches
}

export interface TableHighlighter {
  /** Highlight `matches` (index `active` in bold; -1 for none); kept up to date as the table re-renders. */
  set(matches: CellMatch[], active: number): void
  /** The rendered cell element, if its row is in the window. */
  cellEl(row: number, col: number): Element | undefined
  clear(): void
  destroy(): void
}

/** Paints search matches into a table's rendered cells. */
export function createTableHighlighter(table: VirtualTable): TableHighlighter {
  const highlighter = createHighlighter('odv-search')
  let matches: CellMatch[] = []
  let active = -1

  function cellEl(row: number, col: number): Element | undefined {
    const tr =
      row === -1
        ? table.el.querySelector('thead tr')
        : table.el.querySelector(`tbody tr[data-row="${row}"]`)
    // Cells under a horizontal merge aren't in the DOM, so children[col] would
    // drift; every cell carries its real column index.
    const key = String(col)
    return tr ? Array.from(tr.children).find((c) => (c as HTMLElement).dataset.col === key) : undefined
  }

  function cellNode(row: number, col: number): Text | undefined {
    // A hyperlinked cell holds its text inside an <a>, a wrapped one inside a <div>.
    let node: Node | null | undefined = cellEl(row, col)?.firstChild
    while (node && node.nodeType === Node.ELEMENT_NODE && ((node as Element).tagName === 'A' || (node as Element).tagName === 'DIV')) node = node.firstChild
    return node && node.nodeType === Node.TEXT_NODE ? (node as Text) : undefined
  }

  function apply(): void {
    // Unwrap previous <mark>s first: they split text nodes, which would throw
    // the offsets off when re-collecting ranges.
    highlighter.clear()
    const targets: HighlightTarget[] = []
    matches.forEach((m, i) => {
      const node = cellNode(m.row, m.col)
      if (!node) return
      const len = node.data.length
      const start = Math.min(m.match.start, len)
      const end = Math.min(m.match.end, len)
      if (end <= start) return
      const range = document.createRange()
      range.setStart(node, start)
      range.setEnd(node, end)
      targets.push({ range, active: i === active })
    })
    highlighter.set(targets)
  }

  const off = table.onRender(() => {
    if (matches.length) apply()
  })

  return {
    set(next, activeIndex) {
      matches = next
      active = activeIndex
      apply()
    },
    cellEl,
    clear() {
      matches = []
      active = -1
      highlighter.clear()
    },
    destroy() {
      off()
      matches = []
      highlighter.clear()
    },
  }
}

/**
 * Search provider over table DATA (not the rendered window), so matches on
 * rows that aren't in the DOM are found; selecting one scrolls it into the
 * window and highlights the cell.
 */
export function createTableSearchProvider(source: TableSource, table: VirtualTable): SearchProvider {
  const view = createTableHighlighter(table)
  let matches: CellMatch[] = []
  let run = 0

  return {
    async search(q: string, o?: SearchOptions): Promise<SearchResult> {
      const mine = ++run
      matches = []
      view.clear()
      if (!q.trim()) return { query: q, total: 0, matches: [] }
      const found = await scanSource(source, q, { ...o, cancelled: () => mine !== run })
      if (mine !== run) return { query: q, total: 0, matches: [] } // superseded by a newer search
      matches = found
      view.set(matches, -1)
      const out: SearchMatch[] = matches.map((_m, i) => ({ page: 1, locator: i }))
      return { query: q, total: out.length, matches: out }
    },
    async select(i: number) {
      const m = matches[i]
      if (!m) return { page: 1 }
      if (m.row >= 0) table.scrollToRow(m.row)
      view.set(matches, i)
      // The cell itself (its text may now be wrapped in a <mark>).
      return { page: 1, element: (view.cellEl(m.row, m.col) as HTMLElement | undefined) ?? undefined }
    },
    clear() {
      run++
      matches = []
      view.clear()
    },
  }
}
