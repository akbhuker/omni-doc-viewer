import type { SearchOptions } from '../types'
import { buildIndex, findMatches, type IndexMatch } from '../search/text-index'
import type { TableSource } from './VirtualTable'

// DOM-free on purpose: the spreadsheet worker scans sheets with this too.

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
