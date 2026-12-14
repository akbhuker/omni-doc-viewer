import type { SearchOptions, SearchProvider, SearchResult } from '../../types'
import { createTableHighlighter, type TableHighlighter } from '../../table/search'
import type { VirtualTable } from '../../table/VirtualTable'
import type { SheetCellMatch, SheetSearchOptions } from './protocol'

/** Most matches a workbook search collects; the rest of the workbook is not scanned. */
export const MAX_SEARCH_MATCHES = 10_000

export interface WorkbookSearchHost {
  sheetCount: number
  /** Search every sheet (the engine does it, off the page's thread); run `id` can be cancelled. Matches are in sheet order. */
  scan(id: number, query: string, options: SheetSearchOptions, limit: number): Promise<SheetCellMatch[]>
  cancel(id: number): void
  /** Index of the shown sheet and its table. */
  current(): { index: number; table: VirtualTable } | undefined
  /** Switch to sheet `index` (and tell the viewer); resolves once it is shown. */
  show(index: number): Promise<void>
}

/**
 * Search over every sheet of a workbook. Matches are in sheet order, then row
 * order, with `page` = the 1-based sheet number; selecting one switches sheet
 * and highlights its cell. The scan itself runs in the engine, in chunks that yield, so it can be cancelled.
 */
export function createWorkbookSearch(host: WorkbookSearchHost): { provider: SearchProvider; sheetShown(): void; destroy(): void } {
  let matches: SheetCellMatch[] = []
  let bySheet = new Map<number, number[]>() // sheet -> indexes into `matches`
  let activeMatch = -1
  let run = 0
  let scanning: number | undefined // the scan running in the engine

  function stopScan(): void {
    if (scanning !== undefined) host.cancel(scanning)
    scanning = undefined
  }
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
      stopScan()
      reset()
      if (!q.trim()) return { query: q, total: 0, matches: [] }
      const { signal, ...options } = o ?? {}
      scanning = mine
      const onAbort = (): void => host.cancel(mine)
      signal?.addEventListener('abort', onAbort, { once: true })
      let found: SheetCellMatch[]
      try {
        found = await host.scan(mine, q, options, MAX_SEARCH_MATCHES)
      } catch {
        found = [] // the engine went away (viewer destroyed)
      } finally {
        signal?.removeEventListener('abort', onAbort)
        if (scanning === mine) scanning = undefined
      }
      if (mine !== run) return { query: q, total: 0, matches: [] } // superseded by a newer search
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
      if (host.current()?.index !== m.sheet) await host.show(m.sheet)
      const cur = host.current()
      if (!cur) return { page: m.sheet + 1 }
      cur.table.scrollToRow(m.row)
      refresh()
      return { page: m.sheet + 1, element: (view?.cellEl(m.row, m.col) as HTMLElement | undefined) ?? undefined }
    },
    clear() {
      run++
      stopScan()
      reset()
    },
  }

  return {
    provider,
    /** A sheet was (re)shown: highlight its matches in the fresh table. */
    sheetShown: refresh,
    destroy() {
      run++
      stopScan()
      view?.destroy()
      view = undefined
      viewTable = undefined
    },
  }
}
