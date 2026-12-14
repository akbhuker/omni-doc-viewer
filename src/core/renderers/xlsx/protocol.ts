/**
 * What the spreadsheet worker and the page say to each other.
 *
 * SheetJS parses a big workbook in seconds, and a parse on the page freezes it. So the parse, the
 * style scan and every search/text pass run in a Web Worker (`xlsx.worker.ts`, which serves a
 * {@link HostApi} through {@link serve}), and the page asks for what it shows. When no worker can
 * start, the same host runs on the page (`engine.ts`) and the page cannot tell the difference.
 *
 * Rows travel in {@link RowChunk}s: a chunk is a run of rows packed into ONE string (cells separated
 * by {@link CELL_SEP}) plus typed arrays. That keeps the transfer cheap (one string and two buffers,
 * not 20 000 small strings) and the page's copy small: about the size of the text itself.
 */
import type { FillStyle } from './style'
import type { XfStyle } from './cellstyle'
import type { CellMatch } from '../../table/scan'
import type { ArchiveLimits, SearchOptions } from '../../types'

/** Separates the cells of a packed row. Control characters cannot occur in XML, and the host strips them from other formats. */
export const CELL_SEP = '\u001f'

export interface OpenArgs {
  bytes: Uint8Array
  /** Zip-bomb limits for the archive check that comes before parsing. */
  limits?: ArchiveLimits
  maxRows: number
  showHiddenSheets: boolean
  showHiddenCells: boolean
}

export interface OpenResult {
  /** The sheets to show, in tab order. */
  sheets: Array<{ name: string; hidden: boolean }>
  /** The first sheet that `maxRows` cut, for `meta.truncated`. */
  truncated?: { rows: number; total: number }
}

export interface SheetLayout {
  rowCount: number
  colCount: number
  header: string[]
  colWidths?: number[]
  merges?: Array<{ r: number; c: number; rows: number; cols: number }>
  frozen?: { rows: number; cols: number }
  truncated?: { rows: number; total: number }
  hidden?: { rows: number; cols: number }
  /** Rows in every chunk but the last. */
  chunkRows: number
}

/** What a cell shows besides its text; chunks list the distinct ones they use. */
export interface CellDesc {
  fill?: FillStyle
  xf?: XfStyle
  align?: 'right' | 'center'
}

export interface RowChunk {
  /** First row of the chunk (the visible grid's row index). */
  start: number
  count: number
  /** The rows' cells joined by {@link CELL_SEP}, all rows back to back. */
  text: string
  /** `count + 1` offsets into `text`: row `i` is `text.slice(starts[i], starts[i + 1])`. */
  starts: Uint32Array
  /** `count * colCount` indexes into `descs` (1-based; 0 = nothing special), or absent when no cell has any. */
  meta?: Uint16Array
  descs: CellDesc[]
  /** Hyperlink targets: `[index in meta, target, ...]`. */
  links?: Array<number | string>
}

export interface SheetCellMatch extends CellMatch {
  sheet: number
}

export type SheetSearchOptions = Omit<SearchOptions, 'signal'>

/** The worker's side of the conversation. Every call may be made in any order after `open`. */
export interface HostApi {
  open(args: OpenArgs): Promise<OpenResult>
  layout(sheet: number): Promise<SheetLayout>
  rows(sheet: number, chunk: number): Promise<RowChunk>
  /** The visible-grid cell nearest to an absolute sheet cell (0-based). */
  locate(sheet: number, row: number, col: number): Promise<{ row: number; col: number } | undefined>
  /** Tab-separated text of the visible rows `[start, end)`. */
  text(sheet: number, start: number, end: number): Promise<string>
  /** Every match of `query` over all sheets, in sheet then reading order, up to `limit`. Run `id` can be {@link cancel}led. */
  scan(id: number, query: string, options: SheetSearchOptions, limit: number): Promise<SheetCellMatch[]>
  cancel(id: number): Promise<void>
}

export type HostMethod = keyof HostApi

// --- RPC ---------------------------------------------------------------------------------------------

export interface WireError {
  name: string
  message: string
  code?: string
  format?: string
  details?: unknown
}

export interface Request {
  id: number
  method: HostMethod
  args: unknown[]
}

export type Reply = { id: number; result: unknown } | { id: number; error: WireError }

/** The first thing a worker says: its code (SheetJS included) loaded, or it could not. */
export type Hello = { hello: 'ready' } | { hello: 'failed'; message: string }

export interface ScopeLike {
  postMessage(message: unknown, transfer?: Transferable[]): void
  onmessage: ((event: { data: unknown }) => void) | null
}

export function toWireError(e: unknown): WireError {
  const err = e as { name?: unknown; message?: unknown; code?: unknown; format?: unknown; details?: unknown }
  return {
    name: typeof err?.name === 'string' ? err.name : 'Error',
    message: typeof err?.message === 'string' ? err.message : String(e),
    code: typeof err?.code === 'string' ? err.code : undefined,
    format: typeof err?.format === 'string' ? err.format : undefined,
    details: err?.details,
  }
}

/** The transferable buffers of a reply, so they move instead of being copied. */
function transferOf(result: unknown): Transferable[] {
  const chunk = result as Partial<RowChunk> | undefined
  const out: Transferable[] = []
  if (chunk?.starts instanceof Uint32Array) out.push(chunk.starts.buffer)
  if (chunk?.meta instanceof Uint16Array) out.push(chunk.meta.buffer)
  return out
}

/** Answer the page's requests with `host`; `ready` settles the hello. Used by the worker entry (and by tests, in-process). */
export function serve(host: HostApi, scope: ScopeLike, ready: Promise<void>): void {
  const say = (hello: Hello): void => scope.postMessage(hello)
  ready.then(
    () => say({ hello: 'ready' }),
    (e) => say({ hello: 'failed', message: e instanceof Error ? e.message : String(e) }),
  )
  scope.onmessage = (event) => {
    const req = event.data as Request
    if (!req || typeof req.id !== 'number') return
    let call: Promise<unknown>
    try {
      call = Promise.resolve((host[req.method] as (...a: unknown[]) => Promise<unknown>)(...req.args))
    } catch (e) {
      call = Promise.reject(e)
    }
    call.then(
      (result) => scope.postMessage({ id: req.id, result } satisfies Reply, transferOf(result)),
      (e) => {
        const error = toWireError(e)
        try {
          scope.postMessage({ id: req.id, error } satisfies Reply)
        } catch {
          scope.postMessage({ id: req.id, error: { ...error, details: undefined } } satisfies Reply) // details that cannot be cloned
        }
      },
    )
  }
}
