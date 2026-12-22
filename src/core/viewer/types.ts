import type {
  AnyDocType,
  DocSource,
  SearchOptions,
  FetchOptions,
  RendererLoader,
  RendererRegistration,
  ProgressCallback,
  RenderMeta,
  RenderResult,
  RenderTuning,
  RenderWarning,
  OutlineItem,
  PdfFormField,
  PdfFormValue,
  WatermarkOptions,
} from '../types'
import type { RenderMessages } from '../messages'
import type {
  Annotation,
  AnnotateOptions,
  AnnotationChange,
  AnnotationLoadResult,
  AnnotationPatch,
  AnnotationTool,
  NewAnnotation,
} from '../annotate/types'

/** One highlighted box of a selection, as fractions (0..1) of its page box. */
export interface SelectionRect {
  /** 1-based page (1 for page-less formats; the active sheet for spreadsheets). */
  page: number
  x: number
  y: number
  width: number
  height: number
}

/**
 * A text selection inside the document. `rects` are fractions of each page box
 * (the unrotated page for natively rotated formats), so they do not change
 * with zoom or scroll: apps can store them as citations or annotations.
 */
export interface DocumentSelection {
  text: string
  /** Page the selection starts on. */
  page: number
  rects: SelectionRect[]
  /** A copy of the live DOM range (valid while the document stays rendered). */
  range: Range
}

/** How the pages are laid out in the viewport. */
export type ViewMode = 'continuous' | 'paged'
export type Rotation = 0 | 90 | 180 | 270

export interface ViewerCapabilities {
  /** The document has pages to navigate (page input, prev/next, paged/continuous). */
  paged: boolean
  /** Zooming makes sense for this format (not for video/audio/HTML). */
  zoom: boolean
  /** Printing makes sense for this format (not for video/audio). */
  print: boolean
  /** Rotation is supported (natively by the renderer, or via CSS for images). */
  rotate: boolean
  /** In-document search is available. */
  search: boolean
  /** Thumbnails can be produced. */
  thumbnails: boolean
  /** The document has an outline (table of contents) to show. */
  outline: boolean
  /** The renderer can re-rasterize at a new scale (crisp zoom). */
  rescale: boolean
  /** The document is a PDF with fillable form fields (and `pdf.forms` is not `false`). */
  forms: boolean
  /** Annotations (highlights and notes) are on for this document. */
  annotate: boolean
}

export interface ViewerSearchState {
  query: string
  status: 'idle' | 'searching' | 'done'
  total: number
  /** 1-based index of the active match; 0 when none. */
  current: number
  /** Match case. Kept across `clearSearch()` and new loads. */
  caseSensitive: boolean
  /** Match whole words only. Kept across `clearSearch()` and new loads. */
  wholeWord: boolean
}

export interface LoadProgress {
  loaded: number
  total?: number
}

export interface ViewerState {
  status: 'idle' | 'loading' | 'loaded' | 'error'
  error: Error | null
  type?: AnyDocType
  meta?: RenderMeta
  /** File name of the loaded document (from the URL or `File.name`), when known. */
  filename?: string
  /** Current page, 1-based. */
  page: number
  /** Always ≥ 1. */
  pageCount: number
  zoom: number
  rotation: Rotation
  viewMode: ViewMode
  /** The pointer tool for annotations: `'note'` makes the next click on a page place a note. */
  annotationTool: AnnotationTool
  progress?: LoadProgress
  search: ViewerSearchState
  capabilities: ViewerCapabilities
}

/** Options that may change per load (everything else is fixed at creation). */
export interface LoadOverrides extends RenderTuning {
  type?: AnyDocType
  fetchOptions?: FetchOptions
  theme?: 'light' | 'dark' | 'auto'
  renderers?: Record<string, RendererLoader | RendererRegistration>
  fallback?: AnyDocType | RendererLoader
  /** Merged over `ViewerOptions.messages` for this load. */
  messages?: Partial<RenderMessages>
  /** Replaces `ViewerOptions.annotate` for this load. */
  annotate?: AnnotateOptions
  /** The annotations for this load: replaces the list the viewer kept (see `ViewerOptions.annotations`). */
  annotations?: readonly Annotation[]
  /** Replaces `ViewerOptions.alt` for this load. */
  alt?: string
}

export interface ViewerOptions extends RenderTuning {
  /** Element the document is rendered into (its contents are replaced). */
  host: HTMLElement
  /**
   * Scroll container used for page tracking, jump-to-page and fit-width.
   * Defaults to the nearest scrollable ancestor of `host`.
   */
  scrollElement?: HTMLElement
  /** Default format override for every load. */
  type?: AnyDocType
  fetchOptions?: FetchOptions
  /** Custom / overriding renderers (see `RenderOptions.renderers`). */
  renderers?: Record<string, RendererLoader | RendererRegistration>
  /** Type or loader used when detection fails (see `RenderOptions.fallback`). */
  fallback?: AnyDocType | RendererLoader
  /**
   * Manage paged visibility and zoom on the host (the "viewer" experience).
   * When false the document is a plain continuous stack. Default `true`.
   */
  pagination?: boolean
  initialViewMode?: ViewMode
  /**
   * Zoom after a document loads: a factor (honoured literally), `'fit-width'`,
   * or `'auto'` (fit width only when the current page is wider than the room
   * available, never enlarging — so narrow phones and sidebars shrink pages to
   * fit while wide viewers stay at 100%). Default `1`.
   */
  initialZoom?: number | 'fit-width' | 'auto'
  initialRotation?: Rotation
  /**
   * Attach touch/trackpad gestures to the scroll container: pinch and
   * Ctrl/⌘+wheel to zoom, horizontal swipe to change pages in paged mode.
   * Default `false` for the core; the React component enables it.
   */
  gestures?: boolean
  minZoom?: number
  maxZoom?: number
  zoomStep?: number
  onLoad?: (meta: RenderMeta) => void
  onError?: (error: Error) => void
  onWarning?: (warning: RenderWarning) => void
  onPageChange?: (page: number, total: number) => void
  onProgress?: ProgressCallback
  /**
   * Called (debounced ~100 ms) when the user's text selection inside the
   * document changes: the selection, or `null` once it collapses or leaves.
   * Selections in the toolbar or search box are not reported.
   */
  onSelectionChange?: (selection: DocumentSelection | null) => void
  /**
   * PDF forms: called after the reader changes a field, with the values of all fields keyed by field name
   * (every keystroke in a text field, each click on a checkbox, radio button or choice). Not called for
   * `setFormValues()`.
   */
  onFormChange?: (values: Record<string, PdfFormValue>) => void
  /**
   * Repeated, rotated text laid over every page (or the whole content of
   * page-less formats); also printed. A visual deterrent only: downloads are
   * the original file. Change it later with `setWatermark()`.
   */
  watermark?: string | WatermarkOptions
  /** Colour theme applied to `host` (see `RenderOptions.theme`). */
  theme?: 'light' | 'dark' | 'auto'
  styleNonce?: string
  /**
   * Called after a zoom the user asked for: `zoomIn()` / `zoomOut()` / `resetZoom()` / `setZoom()` (so keys and
   * gestures), `fitWidth()` and `fitPage()`, and only when the zoom changed. Not called for the automatic fit that
   * follows a load, a resize or a rotation. The React viewer uses it to announce the zoom.
   */
  onUserZoom?: (zoom: number) => void
  /** Alternative text of an image document (see `RenderOptions.alt`). Default: the file name. */
  alt?: string
  /**
   * Keyboard shortcuts of `handleKeyDown()`: PageUp/PageDown, n/p, arrows, Home/End and the zoom keys. Set `false`
   * to switch them all off (it then never consumes a key). Default `true`.
   */
  keyboardShortcuts?: boolean
  /**
   * Translations of the strings renderers and the thumbnail / outline widgets
   * put on the page (see `RenderMessages`). Missing keys keep the English
   * defaults. Applied when a document loads.
   */
  messages?: Partial<RenderMessages>
  /** Highlights and comments (PDF): `{ enabled: true }` turns them on. See `RenderOptions.annotate`. */
  annotate?: AnnotateOptions
  /** Saved annotations to show. They stay with the viewer while the same source is reloaded; a new source starts empty. */
  annotations?: readonly Annotation[]
  /** After every user or API change to the list (not after `setAnnotations`). */
  onAnnotationsChange?: (list: Annotation[], change: AnnotationChange) => void
}

export interface ViewerController {
  readonly host: HTMLElement
  getState(): ViewerState
  /** Listen for state changes. Every change produces a new state object. */
  subscribe(listener: (state: ViewerState) => void): () => void

  load(source: DocSource, overrides?: LoadOverrides): Promise<RenderResult>
  reload(): Promise<RenderResult>
  getResult(): RenderResult | null
  /** The effective messages (defaults, `ViewerOptions.messages`, the last load's override). */
  getMessages(): RenderMessages

  goToPage(page: number): void
  nextPage(): void
  prevPage(): void
  getPage(): number
  getPageCount(): number

  setZoom(zoom: number): void
  zoomIn(): void
  zoomOut(): void
  resetZoom(): void
  fitWidth(): void
  fitPage(): void

  /** Rotate by `delta` degrees (default +90). No-op when unsupported. */
  rotate(delta?: 90 | -90 | 180): void
  setRotation(rotation: Rotation): void

  setViewMode(mode: ViewMode): void
  toggleViewMode(): void

  /**
   * Search the document; resolves the number of matches. Omitted `options`
   * keep the current ones (`getState().search.caseSensitive` / `wholeWord`).
   */
  search(query: string, options?: Pick<SearchOptions, 'caseSensitive' | 'wholeWord'>): Promise<number>
  findNext(): Promise<void>
  findPrev(): Promise<void>
  clearSearch(): void

  /** The document's outline (table of contents); empty when it has none. */
  getOutline(): Promise<OutlineItem[]>
  /**
   * Go to an outline entry: switch to its page and scroll its target into
   * view, or open its URL in a new tab (`noopener,noreferrer`). Entries with
   * neither a page nor a URL are labels and do nothing.
   */
  goToOutlineItem(item: OutlineItem): Promise<void>

  /** Print. A PDF form is printed with the values the reader entered. */
  print(): void
  /** Download. A PDF form that was filled in is saved with its values (see `getFilledBytes()`); anything else is the original. */
  download(filename?: string): void

  /** PDF forms: the document's fillable fields, in page order. Empty for any other document. */
  getFormFields(): Promise<PdfFormField[]>
  /** PDF forms: every field's current value keyed by field name. Empty for any other document. */
  getFormValues(): Promise<Record<string, PdfFormValue>>
  /**
   * PDF forms: set field values by name. Unknown names and values that do not fit the field are ignored; pages
   * on screen are redrawn. Read-only fields can be set. A radio group cannot be set to `null` (rejects with a
   * `TypeError`, nothing is written). Does not call `onFormChange`.
   */
  setFormValues(values: Record<string, PdfFormValue>): Promise<void>
  /**
   * The bytes `download()` saves: for a PDF form with entered values, the PDF with those values written into
   * it; otherwise the original bytes. Rejects when no document is loaded.
   */
  getFilledBytes(): Promise<Uint8Array>

  /**
   * Plain text of one page (sheet, for spreadsheets), or of the whole document
   * (pages joined by a blank line). Works for pages that are not rendered or
   * not shown. Resolves `''` before a document has loaded or for images/media.
   */
  getText(options?: { page?: number; signal?: AbortSignal }): Promise<string>
  /** The current selection inside the document, or `null`. */
  getSelection(): DocumentSelection | null
  /** Change or remove (`undefined`) the watermark without reloading the document. */
  setWatermark(watermark: string | WatermarkOptions | undefined): void

  /** The annotations (copies). Before a document has loaded: the list it will start with. */
  getAnnotations(): Annotation[]
  /** Replace the list (invalid entries are skipped and counted; no `onAnnotationsChange`). */
  setAnnotations(list: readonly Annotation[]): AnnotationLoadResult
  /** Add one (needs a loaded, annotatable document); `null` when there is none. Throws a `TypeError` if it is invalid. */
  addAnnotation(annotation: NewAnnotation): Annotation | null
  /** Change one; `null` when the id is unknown or nothing is loaded. */
  updateAnnotation(id: string, patch: AnnotationPatch): Annotation | null
  /** Remove one; `false` when the id is unknown or nothing is loaded. */
  removeAnnotation(id: string): boolean
  /** `'note'`: the next click on a page places a note, then the tool returns to `'select'`. */
  setAnnotationTool(tool: AnnotationTool): void

  /**
   * Handle ←/→, PageUp/PageDown, n/p, Home/End and `+` / `-` / `0` zoom (without Ctrl/Cmd/Alt), and
   * Ctrl/Cmd + `+` / `-` / `0` zoom. Returns true when consumed; always false with `keyboardShortcuts: false`.
   * Keys typed into a field or editable content inside the viewer (and IME composition) are never handled, so it is
   * safe to call it for every `keydown` that bubbles up to a container.
   */
  handleKeyDown(event: KeyboardEvent): boolean

  destroy(): void
}
