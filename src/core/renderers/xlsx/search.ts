import type { SearchOptions, SearchProvider, SearchResult } from '../../types'
import { createTableHighlighter, scanSource, type CellMatch, type TableHighlighter } from '../../table/search'
import type { TableSource, VirtualTable } from '../../table/VirtualTable'

/** Most matches a workbook search collects; the rest of the workbook is not scanned. */
export const MAX_SEARCH_MATCHES = 10_000

interface SheetMatch extends CellMatch {
  sheet: number
}

export interface WorkbookSearchHost {
  sheetCount: number
  /** The data of sheet `index` (0-based), built on demand. */
  sourceOf(index: number): TableSource
  /** Index of the shown sheet and its table. */
  current(): { index: number; table: VirtualTable } | undefined
  /** Switch to sheet `index` (and tell the viewer). */
  show(index: number): void
}

/**
 * Search over every sheet of a workbook. Matches are in sheet order, then row
 * order, with `page` = the 1-based sheet number; selecting one switches sheet
 * and highlights its cell. Sheets are scanned in chunks that yield to the UI.
 */
export function createWorkbookSearch(host: WorkbookSearchHost): { provider: SearchProvider; sheetShown(): void; destroy(): void } {
  let matches: SheetMatch[] = []
  let bySheet = new Map<number, number[]>() // sheet -> indexes into `matches`
  let activeMatch = -1
  let run = 0
  let view: TableHighlighter | undefined
  let viewTable: VirtualTable | undefined

  /** Paint the shown sheet's matches (the active one emphasised). */
  function refresh(): void {
    const cur = host.current()
    if (!cur) return
    if (cur.table !== viewTable) {
      view?.destroy()
      view = createTableHighlighter(cur.table)
      viewTable = cur.table
    }
    const own = bySheet.get(cur.index) ?? []
    view!.set(
      own.map((i) => matches[i]!),
      own.indexOf(activeMatch),
    )
  }

  function reset(): void {
    matches = []
    bySheet = new Map()
    activeMatch = -1
    view?.clear()
  }

  const provider: SearchProvider = {
    scope: 'document',
    async search(q: string, o?: SearchOptions): Promise<SearchResult> {
      const mine = ++run
      reset()
      if (!q.trim()) return { query: q, total: 0, matches: [] }
      const found: SheetMatch[] = []
      for (let sheet = 0; sheet < host.sheetCount && found.length < MAX_SEARCH_MATCHES; sheet++) {
        const cells = await scanSource(host.sourceOf(sheet), q, {
          ...o,
          header: false, // column letters are not content
          limit: MAX_SEARCH_MATCHES - found.length,
          cancelled: () => mine !== run,
        })
        if (mine !== run) return { query: q, total: 0, matches: [] } // superseded by a newer search
        for (const c of cells) found.push({ ...c, sheet })
        await new Promise((r) => setTimeout(r, 0))
        if (mine !== run) return { query: q, total: 0, matches: [] }
      }
      matches = found
      found.forEach((m, i) => {
        const list = bySheet.get(m.sheet)
        if (list) list.push(i)
        else bySheet.set(m.sheet, [i])
      })
      refresh()
      return { query: q, total: found.length, matches: found.map((m, i) => ({ page: m.sheet + 1, locator: i })) }
    },
    async select(i: number) {
      const m = matches[i]
      if (!m) return { page: (host.current()?.index ?? 0) + 1 }
      activeMatch = i
      if (host.current()?.index !== m.sheet) host.show(m.sheet)
      const cur = host.current()
      if (!cur) return { page: m.sheet + 1 }
      cur.table.scrollToRow(m.row)
      refresh()
      return { page: m.sheet + 1, element: (view?.cellEl(m.row, m.col) as HTMLElement | undefined) ?? undefined }
    },
    clear() {
      run++
      reset()
    },
  }

  return {
    provider,
    /** A sheet was (re)shown: highlight its matches in the fresh table. */
    sheetShown: refresh,
    destroy() {
      run++
      view?.destroy()
      view = undefined
      viewTable = undefined
    },
  }
}
