import type { RenderMessages } from './messages'
import type {
  Annotation,
  AnnotateOptions,
  AnnotationChange,
  AnnotationLoadResult,
  AnnotationPatch,
  AnnotationTool,
  NewAnnotation,
} from './annotate/types'

/**
 * The document formats this package can render fully client-side.
 */
export type DocType =
  | 'pdf'
  | 'docx'
  | 'xlsx'
  | 'pptx'
  | 'image'
  | 'text'
  | 'markdown'
  | 'csv'
  | 'video'
  | 'audio'
  | 'html'
  | 'json'
  | 'code'
  | 'tiff'
  | 'epub'
  | 'rtf'

/**
 * A built-in {@link DocType} or any type registered with `registerRenderer()`.
 * (`string & {}` keeps autocompletion for the built-ins.)
 */
export type AnyDocType = DocType | (string & {})

/** Loads a renderer module on demand (keeps engines out of the core bundle). */
export type RendererLoader = () => Promise<{ render: Renderer }>

/** A custom renderer plus how to detect its documents. */
export interface RendererRegistration {
  load: RendererLoader
  /** File extensions (without the dot) that map to this type; override built-ins. */
  extensions?: string[]
  /** MIME types that map to this type. */
  mimeTypes?: string[]
  /** Magic-byte sniffer; runs before the built-in byte detection. */
  sniff?: (bytes: Uint8Array) => boolean
}

/**
 * Anything you can hand to {@link renderDocument} as the document to display.
 *
 * - `string`  — a URL (http(s) or blob:) that will be fetched, or a `data:` URL
 *   (decoded locally, never fetched)
 * - `File` / `Blob` — e.g. from an `<input type="file">` or drag-drop
 * - `ArrayBuffer` / `Uint8Array` — raw bytes you already have in memory
 * - `Response` — an already-fetched response (its body is read, with progress)
 * - `{ base64 }` — base64-encoded bytes, e.g. from a JSON API
 */
export type DocSource = string | File | Blob | ArrayBuffer | Uint8Array | Response | Base64Source

/** Base64-encoded document bytes with optional hints for detection. */
export interface Base64Source {
  base64: string
  filename?: string
  mime?: string
}

/**
 * Extra `fetch()` options for URL sources — headers, credentials, mode, …
 * Either a `RequestInit` or a function that builds one per URL (e.g. to sign
 * the request). The `signal` is always managed by the library.
 */
export type FetchOptions = RequestInit | ((url: string) => RequestInit | Promise<RequestInit>)

/** Download progress callback. `total` is undefined when the size is unknown. */
export type ProgressCallback = (loaded: number, total?: number) => void

/**
 * Metadata reported once a document has loaded.
 */
export interface RenderMeta {
  type: AnyDocType
  /**
   * Number of "pages" in the document, when meaningful:
   * PDF pages, PPTX slides, or XLSX sheets. Omitted for DOCX (continuous flow).
   */
  pageCount?: number
  /** Set when a row cap cut the data (CSV/XLSX): how many rows are shown vs. present. */
  truncated?: { rows: number; total: number }
}

/**
 * Per-format tuning. All optional.
 */
export interface RenderTuning {
  pdf?: PdfTuning
  pptx?: {
    /** Slide width in px. Defaults to the container width (or 960). */
    width?: number
    /** Slide height in px. Defaults to width * 9/16. */
    height?: number
    /** Render slides flagged hidden in PowerPoint. Default `false`. */
    showHiddenSlides?: boolean
  }
  docx?: DocxTuning
  csv?: CsvTuning
  xlsx?: XlsxTuning
  tiff?: TiffTuning
  html?: HtmlTuning
  code?: CodeTuning
  /** Safety limits for archive-based formats (see {@link ArchiveLimits}). */
  limits?: ArchiveLimits
}

/**
 * Zip-bomb limits for `.docx`, `.pptx`, `.xlsx` (and friends) and, as the book-wide budget, `.epub`.
 * The archive is inflated once before the engine sees it, counting what it REALLY produces (the sizes
 * in the file's headers are not trusted); beyond a limit the render rejects with `RenderError`
 * `ARCHIVE_TOO_LARGE`. All optional.
 */
export interface ArchiveLimits {
  /** Most bytes the whole archive may inflate to. Default 1 GiB (EPUB: 200 MB). */
  maxUncompressedBytes?: number
  /** Most a single part (over 10 MB) may expand compared with its stored size. Default 200 (EPUB: 150). */
  maxCompressionRatio?: number
}

/** Source code / JSON / Markdown code-fence options. */
export interface CodeTuning {
  /** Syntax highlighting (highlight.js, loaded lazily). Default `true`. */
  highlight?: boolean
  /** Force a language (file extension or highlight.js name, e.g. `'python'`) instead of using the file name. */
  language?: string
  /** Skip highlighting above this many characters (it also skips files with very long lines). Default `300000`. */
  maxHighlightLength?: number
}

/** Watermark text and look. Plain strings use the defaults. */
export interface WatermarkOptions {
  /** The text to repeat. Escaped before use; empty text means no watermark. */
  text: string
  /** 0..1. Default `0.15`. */
  opacity?: number
  /** Any CSS colour (no `var()`). Default `'#000000'`. */
  color?: string
  /** Font size in CSS px at 100% zoom. Default `24`. */
  fontSize?: number
  /** Degrees, clockwise-positive. Default `-30` (rising to the right). */
  rotation?: number
  /** Space in px between repeats. Default `100`. */
  gap?: number
}

/** HTML document options. */
export interface HtmlTuning {
  /**
   * Run the markup through DOMPurify before display (scripts, event handlers
   * and embeds are removed). The document is always shown in a fully
   * sandboxed iframe as well. Default `true`.
   */
  sanitize?: boolean
  /** Iframe height (CSS length). Default `'80vh'`. */
  height?: string
}

/** Spreadsheet options. */
export interface XlsxTuning {
  /** Show sheets flagged hidden / very hidden in the workbook. Default `false`. */
  showHiddenSheets?: boolean
  /** Show rows and columns hidden in the workbook. Default `false`. */
  showHiddenCells?: boolean
  /** Rows parsed per sheet (the rest are counted and reported). Default 200 000. */
  maxRows?: number
  /**
   * Read the workbook in a Web Worker, so a big file never freezes the page. Default `true`. When no worker can
   * start (blocked by a CSP, a bundler that does not emit it, `file://`), the workbook is read on the page and an
   * `xlsx/worker-fallback` warning says why. `false` always reads on the page.
   */
  worker?: boolean
  /** URL of the spreadsheet worker script, for bundlers that cannot resolve the bundled one (`omni-doc-viewer/dist/xlsx.worker.standalone.js`, hosted by you). */
  workerSrc?: string
}

/** TIFF options. */
export interface TiffTuning {
  /**
   * Decode the pages in a Web Worker, so a big scan never freezes the page. Default `true`. When no worker can
   * start (blocked by a CSP, a bundler that does not emit it, `file://`), the pages are decoded on the page and a
   * `tiff/worker-fallback` warning says why. `false` always decodes on the page.
   */
  worker?: boolean
  /** URL of the TIFF worker script, for bundlers that cannot resolve the bundled one (`omni-doc-viewer/dist/tiff.worker.standalone.js`, hosted by you). */
  workerSrc?: string
}

/** CSV / TSV options. */
export interface CsvTuning {
  /** Field delimiter. Auto-detected (`,` `\t` `;` `|`) when omitted. */
  delimiter?: string
  /** Keep at most this many data rows (the rest are counted and reported). Default 200 000. */
  maxRows?: number
}

/** Why a PDF password is being requested. */
export type PdfPasswordReason = 'need' | 'incorrect'

/**
 * Supplies the password for an encrypted PDF. Return `null`/`undefined` to
 * give up (the render rejects with `RenderError` code `PDF_PASSWORD_REQUIRED`).
 */
export type PdfPasswordProvider = (
  reason: PdfPasswordReason,
) => string | null | undefined | Promise<string | null | undefined>

/** PDF rendering options (pdf.js). All optional. */
export interface PdfTuning {
  /** Canvas render scale. Default 1.5 (crisp on most displays). */
  scale?: number
  /**
   * Explicit URL for the pdf.js web worker. If omitted the worker bundled
   * with `pdfjs-dist` is resolved via `import.meta.url` (Vite, webpack 5,
   * Next.js) and verified with a quick request; see `workerFallbackCdn`.
   */
  workerSrc?: string
  /**
   * When the bundled worker can't be loaded (404, HTML fallback page, CSP),
   * load the same pdf.js version from a CDN instead. `true` uses jsDelivr;
   * a string is a URL template with `{version}`, e.g.
   * `'https://unpkg.com/pdfjs-dist@{version}/'`. Default `false` (offline-first).
   */
  workerFallbackCdn?: boolean | string
  /**
   * Base URL of a self-hosted copy of the `pdfjs-dist` package (the folder
   * containing `cmaps/`, `standard_fonts/`, `wasm/`). Needed for CJK fonts and
   * JPEG-2000 images when your bundler doesn't expose those folders.
   * Derived automatically from `workerSrc` when it ends in `build/pdf.worker*.mjs`.
   */
  assetsUrl?: string
  /** Override the CMap folder URL (defaults from `assetsUrl`). */
  cMapUrl?: string
  /** Override the standard-fonts folder URL (defaults from `assetsUrl`). */
  standardFontDataUrl?: string
  /** Override the wasm folder URL (JPX/ICC decoders; defaults from `assetsUrl`). */
  wasmUrl?: string
  /** Override the ICC profiles folder URL (defaults from `assetsUrl`). */
  iccUrl?: string
  /**
   * Overlay a selectable, searchable text layer on each page (enables
   * copy/paste, browser Ctrl+F, and screen-reader access). Default `true`.
   * Set `false` for a pure-canvas render (slightly faster, image-only).
   */
  textLayer?: boolean
  /**
   * Password for encrypted PDFs: a string, or a function called with
   * `'need'` (first attempt) / `'incorrect'` (wrong password) that returns
   * the password (or `null` to cancel).
   */
  password?: string | PdfPasswordProvider
  /**
   * Load the `pdfjs-dist/legacy` build (older browsers). Default `false`.
   */
  legacy?: boolean
  /** Render link annotations (clickable URLs and internal jumps). Default `true`. */
  annotations?: boolean
  /**
   * Show a PDF's AcroForm fields (text, multiline, checkbox, radio, drop-down, list) as real inputs the
   * reader can fill in. Values live in pdf.js's `annotationStorage`, so they survive scrolling pages out of
   * view, zoom and rotation, and are saved by `getFilledBytes()` / `download()`. `false` keeps the static
   * look (the field values are painted into the page and cannot be edited). PDF JavaScript is never run
   * (`enableScripting` stays off) and XFA forms are not supported. Default `true`.
   */
  forms?: boolean
  /** Where external links open. Default `'_blank'`. */
  externalLinkTarget?: '_blank' | '_self'
  /**
   * Upper bound on simultaneously rasterized pages (memory cap on top of
   * viewport-based virtualization). Default `12`.
   */
  maxRenderedPages?: number
  /**
   * Open a PDF given as a URL by fetching only the byte ranges pdf.js needs (the first part, the index at the end of
   * the file, then the pages you look at) instead of downloading the whole file first. On by default; it needs a
   * server that answers `Range` requests (a 206 response with a readable `Content-Range`) and quietly falls back to
   * a normal download when the server does not. `false` always downloads the whole file; an object tunes it, see
   * {@link PdfRangeLoading}. Only URL strings use it: `File`, `Blob`, bytes, `Response` and `data:` sources are
   * already in memory. While it is in use `RenderResult.bytes` is not set (see `RenderResult.getBytes()`).
   */
  rangeLoading?: boolean | PdfRangeLoading
}

/** Tuning for {@link PdfTuning.rangeLoading}. All optional. */
export interface PdfRangeLoading {
  /**
   * Size in bytes of the first request and the unit of every later one (requests are rounded to it).
   * Bigger means fewer round trips and more bytes per page; smaller the opposite. Default `262144` (256 KiB);
   * values are kept between 16 KiB and 16 MiB.
   */
  chunkSize?: number
  /**
   * After the document has opened, keep downloading the rest of the file in the background (so later pages are
   * instant) instead of only what you look at. Default `false`.
   */
  autoFetch?: boolean
}

/**
 * Word rendering options, forwarded to docx-preview. All optional; the
 * defaults match what the library rendered before these were exposed.
 */
export interface DocxTuning {
  /** Break the document into pages (one `<section>` per page). Default `true`. */
  breakPages?: boolean
  /**
   * Also break on `<w:lastRenderedPageBreak/>` marks left by Word — closer to
   * Word's own pagination for documents saved by MS Word. Default `true`
   * (ignored) for compatibility; set `false` to honour them.
   */
  ignoreLastRenderedPageBreak?: boolean
  /** Render page headers. Default `true`. */
  renderHeaders?: boolean
  /** Render page footers. Default `true`. */
  renderFooters?: boolean
  /** Render footnotes. Default `true`. */
  renderFootnotes?: boolean
  /** Render endnotes. Default `true`. */
  renderEndnotes?: boolean
  /** Render review comments (experimental in docx-preview). Default `false`. */
  renderComments?: boolean
  /** Render tracked changes (insertions/deletions). Default `false`. */
  renderChanges?: boolean
  /** Ignore the page width from the document (fluid layout). Default `false`. */
  ignoreWidth?: boolean
  /** Ignore the page height from the document. Default `false`. */
  ignoreHeight?: boolean
  /** Skip embedded fonts. Default `false`. */
  ignoreFonts?: boolean
}

/** The kinds of PDF form field the viewer lets you fill in. Push buttons and signature fields are not listed. */
export type PdfFormFieldType = 'text' | 'multiline' | 'checkbox' | 'radio' | 'combo' | 'list'

/**
 * What a field holds. `text` / `multiline`: a string. `checkbox`: `true` when checked. `radio`: the export value
 * of the selected button, or `null`. `combo`: the selected option's value, or `null`. `list`: the selected
 * option's value or `null`, or (when {@link PdfFormField.multiple}) an array of the selected values.
 */
export type PdfFormValue = string | boolean | string[] | null

/** One choice of a radio group, drop-down or list: `value` is what is stored, `label` what the reader sees. */
export interface PdfFormOption {
  value: string
  label: string
}

/** A fillable field of a PDF (see {@link RenderResult.getFormFields}). */
export interface PdfFormField {
  /** The field's full name (`parent.child` for nested fields); the key of `getFormValues()`. */
  name: string
  type: PdfFormFieldType
  /** The current value, including what the reader has typed. */
  value: PdfFormValue
  /** The choices of a `radio`, `combo` or `list` field. */
  options?: PdfFormOption[]
  /** A `list` that allows more than one selection (its value is then an array). */
  multiple?: boolean
  readOnly: boolean
  required: boolean
  /** 1-based page of the field's first widget. */
  page: number
}

/**
 * A recoverable problem a renderer worked around (e.g. a repaired PPTX part,
 * a pdf.js worker that fell back to the main thread). Reported through
 * {@link RenderOptions.onWarning}; never thrown.
 */
export interface RenderWarning {
  /** Stable machine-readable code, e.g. `pptx/removed-phantom-overrides`. */
  code: string
  /** The format being rendered when the warning was raised. */
  format?: AnyDocType
  /** Human-readable explanation. */
  message: string
  /** Optional structured context for logging / bug reports. */
  details?: unknown
}

export interface RenderOptions extends RenderTuning {
  /** Element to render the document into. Its contents are replaced. */
  container: HTMLElement
  /** The document to display. */
  source: DocSource
  /**
   * Skip auto-detection and force a format. Useful when the source has no
   * filename/extension and you already know the type.
   */
  type?: AnyDocType
  /**
   * Per-call renderers: add custom types or override built-ins. Take
   * precedence over `registerRenderer()` and the built-ins.
   */
  renderers?: Record<string, RendererLoader | RendererRegistration>
  /**
   * Type (or loader) to use when the format can't be determined, instead of
   * throwing `FormatDetectionError`. Not used for legacy `.doc`/`.ppt`.
   */
  fallback?: AnyDocType | RendererLoader
  /** Abort an in-flight render (e.g. when the source changes). */
  signal?: AbortSignal
  /**
   * Headers / credentials for URL sources (auth-gated files, S3 signed URLs,
   * cookies). Ignored for non-URL sources.
   */
  fetchOptions?: FetchOptions
  /** Download progress for URL/Response sources (and a single 100% for local ones). */
  onProgress?: ProgressCallback
  /**
   * Called when the document asks to navigate to a page (an internal PDF
   * link or named action). When omitted, the page is scrolled into view.
   */
  onNavigate?: (page: number) => void
  /**
   * Colour theme. Sets `data-odv-theme` on the container and injects the
   * `--odv-*` tokens; `'auto'` follows `prefers-color-scheme`. When omitted,
   * nothing is tagged and the light defaults apply.
   */
  theme?: 'light' | 'dark' | 'auto'
  /** CSP nonce applied to every `<style>` element the library injects. */
  styleNonce?: string
  /**
   * Translations of the strings renderers put on the page (notices, accessible
   * names, in-page fallbacks). Missing keys keep the English defaults.
   */
  messages?: Partial<RenderMessages>
  /**
   * Highlights and comments over the document (PDF only for now). Off unless `annotate.enabled` is `true`.
   * See {@link Annotation} for what is stored and `RenderResult.getAnnotations` to read it back.
   */
  annotate?: AnnotateOptions
  /** Annotations to start with (saved ones). Invalid entries are skipped and reported through `onWarning`. */
  annotations?: readonly Annotation[]
  /**
   * Called after every change made by the user or by `addAnnotation` / `updateAnnotation` / `removeAnnotation`
   * (not after `setAnnotations`, which is you loading a list). `list` is the whole list after the change.
   */
  onAnnotationsChange?: (list: Annotation[], change: AnnotationChange) => void
  /** Called when the pointer tool changes (a note was placed, Escape pressed): `'select'` or `'note'`. */
  onAnnotationToolChange?: (tool: AnnotationTool) => void
  /**
   * Alternative text of an image document (`<img alt>`). Default: the file name, or the `imageAlt` message when the
   * source has none. Pass `''` to mark a purely decorative image.
   */
  alt?: string
  /** Called if rendering fails. The returned promise also rejects. */
  onError?: (error: Error) => void
  /**
   * PDF forms: called after the reader changes a field (every keystroke in a text field, each click on a
   * checkbox, radio button or choice) with the values of all fields, keyed by field name. Not called for
   * `setFormValues()`.
   */
  onFormChange?: (values: Record<string, PdfFormValue>) => void
  /**
   * Called for recoverable problems the renderer worked around. Useful for
   * diagnostics and bug reports; rendering continues.
   */
  onWarning?: (warning: RenderWarning) => void
}

/**
 * Handle returned by {@link renderDocument}. Call {@link RenderResult.destroy}
 * to tear down listeners, free engine resources, and clear the container.
 */
export interface RenderResult {
  type: AnyDocType
  meta: RenderMeta
  /**
   * The individual page elements in render order (PDF pages, PPTX slides,
   * DOCX paginated sections). Used by the viewer to drive page-by-page
   * navigation and the "current / total" indicator. Omitted for formats with
   * no meaningful page model (e.g. XLSX, which navigates by sheet tabs).
   */
  pages?: HTMLElement[]
  /**
   * The exact bytes that were rendered (fetched / read from the source). Lets
   * callers download or print the original without re-fetching — and without
   * cross-origin restrictions, since a same-origin Blob URL can be built.
   */
  bytes?: Uint8Array
  /** Best-effort filename (from the URL path or `File.name`), if known. */
  filename?: string
  /**
   * The whole file as bytes. Present when {@link RenderResult.bytes} is not: a PDF opened from a URL with range
   * loading (see `PdfTuning.rangeLoading`) only holds the parts it has fetched, so this downloads whatever is still
   * missing and resolves the complete file. Use `view.bytes ?? await view.getBytes?.()`.
   */
  getBytes?(): Promise<Uint8Array>
  destroy(): void

  // --- Optional capabilities a renderer may implement. The viewer controller
  // feature-detects them; formats without them get generic fallbacks. ---

  /** Re-rasterize at a new engine scale (crisp zoom for canvas renderers). */
  setScale?(scale: number): Promise<void> | void
  /** Native rotation, in degrees clockwise. */
  rotate?(rotation: 0 | 90 | 180 | 270): Promise<void> | void
  /** Format-specific page switch (e.g. activate a spreadsheet tab). */
  goToPage?(page: number): void | Promise<void>
  /**
   * Complete printable HTML, for renderers whose live DOM is only a window
   * onto the data (virtualized tables). Must be escaped/safe markup. When
   * absent, the rendered DOM is printed.
   *
   * For TIFF, await {@link RenderResult.preparePrint} first: pages that are not on screen are decoded
   * (in the worker) by it, and print as a "could not be decoded" note otherwise. The prepared pages are
   * let go right after the markup is built, so every print awaits `preparePrint()` again.
   */
  getPrintHtml?(): string
  /**
   * Resolves once {@link RenderResult.getPrintHtml} has all it needs. For renderers whose data
   * arrives in the background (a big spreadsheet) or is decoded on demand (TIFF pages); the viewer
   * awaits it before printing. Overlapping calls share one run. Call it before every
   * `getPrintHtml()` when you print yourself.
   */
  preparePrint?(): Promise<void>
  /**
   * Plain text of one page (1-based) or, without `page`, of the whole document
   * (pages joined by a blank line). Works for pages that are not rendered
   * (virtualized) or not shown. Formats without it get a DOM-based fallback in
   * the viewer controller.
   */
  getText?(page?: number, signal?: AbortSignal): Promise<string>
  /**
   * Rasterize one page (1-based) at `dpi` as a JPEG, for printing a watermarked
   * PDF. `width`/`height` are the page's physical size in CSS px (96 dpi).
   */
  renderPageImage?(
    page: number,
    options: { dpi: number; signal?: AbortSignal },
  ): Promise<{ blob: Blob; width: number; height: number }>
  /**
   * The annotations (highlights and notes). Present when the renderer supports them and `annotate.enabled`
   * is set. Everything returned is a copy; edit through the methods below.
   */
  getAnnotations?(): Annotation[]
  /** Replace the list. Invalid entries are skipped and counted (and reported as an `annotations/invalid` warning). */
  setAnnotations?(list: readonly Annotation[]): AnnotationLoadResult
  /** Add one; fills in `id`, `color`, `author` and the timestamps. Throws a `TypeError` for an invalid annotation. */
  addAnnotation?(annotation: NewAnnotation): Annotation
  /** Change one; resolves `null` when there is no annotation with that id. */
  updateAnnotation?(id: string, patch: AnnotationPatch): Annotation | null
  /** Remove one; resolves `false` when there is no annotation with that id. */
  removeAnnotation?(id: string): boolean
  /** `'note'`: the next click on a page places a note. */
  setAnnotationTool?(tool: AnnotationTool): void
  /** In-document text search (see {@link SearchProvider}). */
  search?: SearchProvider
  /** Page thumbnails (see {@link ThumbnailProvider}). */
  thumbnails?: ThumbnailProvider
  /** Document outline / table of contents (see {@link OutlineProvider}). Present only when the document has entries. */
  outline?: OutlineProvider
  /**
   * PDF forms (present only for a PDF that has fillable fields and `pdf.forms` is not `false`).
   * The fields, in page order. Resolves once the document's widgets have been read.
   */
  getFormFields?(): Promise<PdfFormField[]>
  /** PDF forms: every field's current value, keyed by field name. */
  getFormValues?(): Promise<Record<string, PdfFormValue>>
  /**
   * PDF forms: set field values by name. Unknown names and values that do not fit the field (a string for a
   * checkbox, an option that does not exist) are ignored. Rendered pages are redrawn with the new values.
   * Read-only fields can be set (the reader cannot change them). A radio group cannot be set to `null`: that
   * rejects with a `TypeError` and nothing is written (a saved PDF could not say "none selected").
   */
  setFormValues?(values: Record<string, PdfFormValue>): Promise<void>
  /**
   * PDF forms: the PDF with the current field values written into it (pdf.js `saveDocument()`), or the
   * original bytes when nothing was changed.
   */
  getFilledBytes?(): Promise<Uint8Array>
  /** PDF forms: `true` once the reader or `setFormValues()` has changed a field. */
  hasFormChanges?(): boolean
  /**
   * Subscribe to "page N was (re)rendered" — virtualized renderers re-create
   * page content as it scrolls into view. Returns an unsubscribe function.
   */
  onPageRendered?(listener: (page: number) => void): () => void
}

export interface SearchOptions {
  /** Default `false`. */
  caseSensitive?: boolean
  /** Default `false`. */
  wholeWord?: boolean
  signal?: AbortSignal
}

export interface SearchMatch {
  /** 1-based page (1 for single-flow formats). */
  page: number
  /** Provider-private locator used by `select()`. */
  locator: unknown
}

export interface SearchResult {
  query: string
  total: number
  matches: SearchMatch[]
}

/** Implemented by renderers that support in-document search. */
export interface SearchProvider {
  /**
   * What one `search()` covers. `'document'` (the default) is the whole file,
   * so changing page never repeats it; `'page'` covers only the page being
   * shown, so the viewer searches again when the page changes.
   */
  scope?: 'document' | 'page'
  /** Find every match (highlighting them) and return them in document order. */
  search(query: string, options?: SearchOptions): Promise<SearchResult>
  /**
   * Make match `index` (0-based) the active one, ensuring it is materialized
   * (virtualized pages get rendered), and return where it is.
   */
  select(index: number): Promise<{ page: number; element?: Element | Range }>
  /** Remove all highlights and forget the query. */
  clear(): void
}

/** Implemented by renderers that can produce page thumbnails. */
export interface ThumbnailProvider {
  readonly count: number
  /** A fresh element sized to `width` px (aspect preserved). */
  render(index: number, options: { width: number; signal?: AbortSignal }): Promise<HTMLElement>
  destroy?(): void
}

/** One entry of a document outline (table of contents). */
export interface OutlineItem {
  title: string
  /** Nesting depth, 1-based (top-level entries are 1). */
  level: number
  /** 1-based page the entry points at; absent for labels and external links. */
  page?: number
  /** External link target (PDF outline entries that open a URL). */
  url?: string
  children: OutlineItem[]
}

/** Implemented by renderers that can list a document's outline. */
export interface OutlineProvider {
  /** The outline tree. Always resolves the same item objects, so they can be passed back to `goTo`. */
  items(): Promise<OutlineItem[]>
  /**
   * Make an entry's target reachable (virtualized pages get rendered) and
   * return where it is: the 1-based page plus, when known, the element to
   * scroll into view.
   */
  goTo(item: OutlineItem): Promise<{ page: number; element?: Element }>
}

/**
 * A document that is read from its URL piece by piece (see `PdfTuning.rangeLoading`). Only handed to the built-in
 * PDF renderer, never to a renderer you register.
 */
export interface RangeSource {
  /** The size of the whole file, from the server's `Content-Range`. */
  total: number
  /**
   * Fetch bytes `begin` up to (not including) `end`. Resolves exactly `end - begin` bytes or rejects: a server that
   * answers with anything else (no 206, another range, another size, a different file, a short or long body) is an error.
   */
  fetchRange(begin: number, end: number, signal?: AbortSignal): Promise<Uint8Array>
}

/** Normalized input handed to an individual renderer. */
export interface RendererInput {
  container: HTMLElement
  /** The document. With {@link RendererInput.range} set it is only the first part of the file. */
  bytes: Uint8Array
  /** Set (for the built-in PDF renderer only) when `bytes` is the start of a file that is fetched on demand. */
  range?: RangeSource
  /** The resolved document type this renderer was chosen for. */
  type: AnyDocType
  /** Filename hint, if the source carried one. */
  filename?: string
  /** MIME type hint (Content-Type / data: URL), if the source carried one. */
  mime?: string
  options: RenderOptions
  signal?: AbortSignal
  /** Report a recoverable problem (forwards to `options.onWarning`). */
  warn: (warning: Omit<RenderWarning, 'format'> & { format?: AnyDocType }) => void
}

/** A single-format renderer (one per file in `renderers/`). */
export type Renderer = (input: RendererInput) => Promise<RenderResult>

/**
 * Thrown for documents we deliberately do not support client-side:
 * the legacy binary `.doc` and `.ppt` (pre-2007 OLE) formats, which require
 * a server-side converter (LibreOffice / cloud API) we explicitly avoid.
 */
export class UnsupportedFormatError extends Error {
  constructor(
    message: string,
    public readonly detectedFormat?: string,
  ) {
    super(message)
    this.name = 'UnsupportedFormatError'
  }
}

/**
 * Thrown by renderers for failures that have a stable, machine-readable cause
 * (e.g. `PPTX_NO_SLIDES`, `PDF_PASSWORD_REQUIRED`). Inspect `code` to branch
 * on the reason and `details` for structured context.
 */
export class RenderError extends Error {
  constructor(
    message: string,
    public readonly code: string,
    public readonly format?: AnyDocType,
    public readonly details?: unknown,
  ) {
    super(message)
    this.name = 'RenderError'
  }
}

/** Thrown when a document's format cannot be determined. */
export class FormatDetectionError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'FormatDetectionError'
  }
}
