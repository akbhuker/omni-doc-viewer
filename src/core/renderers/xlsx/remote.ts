/**
 * One worksheet as the page sees it: a synchronous `TableSource` over row chunks fetched from the
 * engine (see `protocol.ts`).
 *
 * Only the chunk holding the first rows is awaited before the table is drawn. The rest of the shown
 * sheet streams in behind it, in order, while a chunk the table asks for jumps the queue. A row whose
 * chunk has not arrived yet reads as blank (and the table redraws when it does), so scrolling never
 * waits and never blocks. Chunks are kept packed (one string and two typed arrays each), so a sheet
 * costs about as much memory as its text, not one object per cell.
 */
import type { CellInfo, CellTextStyle, TableSource } from '../../table/VirtualTable'
import type { Engine } from './engine'
import type { Presenter, XfStyle } from './cellstyle'
import { externalHref } from './links'
import { CELL_SEP, type CellDesc, type RowChunk, type SheetLayout } from './protocol'

interface Chunk {
  start: number
  count: number
  text: string
  starts: Uint32Array
  meta?: Uint16Array
  descs: CellDesc[]
  links?: Map<number, string>
}

export interface RemoteSheet {
  layout: SheetLayout
  source: TableSource
  /** Called when rows `[start, end)` have arrived (the table redraws if they are in view). */
  onRows: ((start: number, end: number) => void) | undefined
  /** Start (or resume) loading the rest of the sheet behind what the table asks for. */
  stream(): void
  /** Whether every row has arrived. */
  complete(): boolean
  /** Resolves when every row has arrived. */
  loadAll(): Promise<void>
  /** Stop streaming and let go of the packed rows, except the first chunk (kept so the sheet reopens at once). */
  release(): void
}

export interface RemoteSheetDeps {
  engine: Engine
  sheet: number
  layout: SheetLayout
  presenter: Presenter
  /** Whether an internal hyperlink target points somewhere in this workbook. */
  isInternalLink(target: string): boolean
}

function decode(chunk: RowChunk, intern: (xf: XfStyle) => XfStyle): Chunk {
  let links: Map<number, string> | undefined
  if (chunk.links) {
    links = new Map()
    for (let i = 0; i < chunk.links.length; i += 2) links.set(chunk.links[i] as number, chunk.links[i + 1] as string)
  }
  return {
    start: chunk.start,
    count: chunk.count,
    text: chunk.text,
    starts: chunk.starts,
    meta: chunk.meta,
    links,
    descs: chunk.descs.map((d) => (d.xf ? { ...d, xf: intern(d.xf) } : d)),
  }
}

/** Fetch a sheet's layout and first rows, and make it a {@link RemoteSheet}. */
export async function openRemoteSheet(deps: RemoteSheetDeps): Promise<RemoteSheet> {
  const { engine, sheet, layout, presenter } = deps
  const { rowCount, colCount, chunkRows } = layout
  const chunkCount = Math.ceil(rowCount / chunkRows)
  const chunks = new Map<number, Chunk>()
  const pending = new Map<number, Promise<void>>()
  const failed = new Set<number>()
  const xfs = new Map<string, XfStyle>()
  const intern = (xf: XfStyle): XfStyle => {
    const key = JSON.stringify(xf)
    let hit = xfs.get(key)
    if (!hit) xfs.set(key, (hit = xf))
    return hit
  }
  let live = true
  let streamId = 0
  const self: RemoteSheet = { layout, source: undefined as unknown as TableSource, onRows: undefined, stream, complete, loadAll, release }

  function fetchChunk(n: number): Promise<void> {
    if (chunks.has(n) || failed.has(n) || n < 0 || n >= chunkCount) return Promise.resolve()
    let p = pending.get(n)
    if (!p) {
      p = engine.call('rows', sheet, n).then(
        (raw) => {
          pending.delete(n)
          if (!live && n !== 0) return // released while it was on its way
          const chunk = decode(raw, intern)
          chunks.set(n, chunk)
          self.onRows?.(chunk.start, chunk.start + chunk.count)
        },
        () => {
          pending.delete(n)
          failed.add(n) // the engine is gone or the chunk cannot be read: do not ask again
        },
      )
      pending.set(n, p)
    }
    return p
  }

  function stream(): void {
    live = true
    const id = ++streamId
    void (async () => {
      for (let n = 0; n < chunkCount && id === streamId; n++) await fetchChunk(n)
    })()
  }

  function complete(): boolean {
    return chunks.size === chunkCount
  }

  async function loadAll(): Promise<void> {
    live = true
    const all: Array<Promise<void>> = []
    for (let n = 0; n < chunkCount; n++) all.push(fetchChunk(n))
    await Promise.all(all)
  }

  function release(): void {
    live = false
    streamId++
    for (const n of Array.from(chunks.keys())) if (n !== 0) chunks.delete(n)
  }

  const rowsReady = (start: number, end: number): boolean => {
    for (let n = Math.floor(start / chunkRows); n <= Math.floor((Math.min(end, rowCount) - 1) / chunkRows); n++) if (!chunks.has(n)) return false
    return true
  }

  const chunkOf = (row: number): Chunk | undefined => chunks.get(Math.floor(row / chunkRows))

  const getCellInfo = (row: number, col: number): CellInfo | undefined => {
    const chunk = chunkOf(row)
    if (!chunk) return undefined
    const at = (row - chunk.start) * colCount + col
    const desc = chunk.meta ? chunk.descs[chunk.meta[at]! - 1] : undefined
    const target = chunk.links?.get(at)
    let link: CellInfo['link']
    if (target !== undefined) {
      const href = externalHref(target)
      if (href) link = { href }
      else if (deps.isInternalLink(target)) link = { internal: target }
    }
    if (!desc && !link) return undefined
    const info = presenter.info(desc?.xf, desc?.align, desc?.fill)
    return link ? { ...info, link } : info
  }

  const getCellTextStyle = (row: number, col: number): CellTextStyle | undefined => {
    const chunk = chunkOf(row)
    const id = chunk?.meta?.[(row - chunk.start) * colCount + col]
    return id ? presenter.text(chunk!.descs[id - 1]?.xf) : undefined
  }

  const source: TableSource = {
    rowCount,
    colCount,
    header: layout.header,
    colWidths: layout.colWidths,
    merges: layout.merges,
    frozen: layout.frozen,
    getCellInfo,
    getCellTextStyle,
    getRows(start, end) {
      end = Math.min(end, rowCount)
      const out: string[][] = []
      for (let row = start; row < end; row++) {
        const chunk = chunkOf(row)
        if (!chunk) {
          void fetchChunk(Math.floor(row / chunkRows)) // blank until it arrives
          out.push([])
          continue
        }
        const i = row - chunk.start
        out.push(chunk.text.slice(chunk.starts[i]!, chunk.starts[i + 1]!).split(CELL_SEP))
      }
      return out
    },
    rowsReady,
    async ensureRows(start, end) {
      const all: Array<Promise<void>> = []
      for (let n = Math.floor(start / chunkRows); n <= Math.floor((Math.min(end, rowCount) - 1) / chunkRows); n++) all.push(fetchChunk(n))
      await Promise.all(all)
    },
  }
  self.source = source
  await fetchChunk(0)
  return self
}
