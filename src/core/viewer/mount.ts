import { createViewer, initialViewerState } from './controller'
import { DEFAULT_MESSAGES, messagesKey, type RenderMessages } from '../messages'
import { invalidWarning, parseAnnotationsLoose } from '../annotate/model'
import type { Annotation, AnnotateOptions, AnnotationChange } from '../annotate/types'
import { isComposingEvent, isTypingEvent } from './keys'
import { ensureStyles, setStyleNonce } from '../styles'
import { THEME_CSS } from '../theme'
import type {
  AnyDocType,
  DocSource,
  FetchOptions,
  PdfFormValue,
  RendererLoader,
  RendererRegistration,
  RenderMeta,
  RenderTuning,
  RenderWarning,
  WatermarkOptions,
} from '../types'
import type { DocumentSelection, ViewerController, ViewerState, ViewMode } from './types'

/**
 * Everything the Vue component, the Svelte action and the `<omni-doc-viewer>` element share: a plain-DOM
 * "viewer shell" around `createViewer()`. It builds the scrollable stage, shows the loading / error / password
 * states, keeps the controller in step with changing options (the same rules as the React component), and
 * cleans up after itself. The shell has no toolbar: drive it with the controller methods (`ViewerApi`).
 */

/** The strings the shell itself prints (on top of the renderers' {@link RenderMessages}). */
export interface MountLabels extends RenderMessages {
  /** Name of the viewer region when `ariaLabel` is not set and no file name is known. */
  documentLabel: string
  loading: string
  loadingProgress: (percent: number) => string
  error: (message: string) => string
  passwordTitle: string
  passwordIncorrect: string
  passwordPlaceholder: string
  passwordSubmit: string
  passwordCancel: string
}

export const DEFAULT_MOUNT_LABELS: MountLabels = {
  ...DEFAULT_MESSAGES,
  documentLabel: 'Document',
  loading: 'Loading document…',
  loadingProgress: (pct) => `Loading document… ${pct}%`,
  error: (message) => `Could not display document: ${message}`,
  passwordTitle: 'This document is password-protected',
  passwordIncorrect: 'Incorrect password, please try again',
  passwordPlaceholder: 'Password',
  passwordSubmit: 'Open',
  passwordCancel: 'Cancel',
}

export interface MountOptions extends RenderTuning {
  /** The document: URL string, File, Blob, ArrayBuffer, Uint8Array, Response or `{ base64 }`. Nothing is shown without one. */
  source?: DocSource | null
  /** Optional format override; skips auto-detection. */
  type?: AnyDocType
  /** Custom renderers / overrides for this viewer. */
  renderers?: Record<string, RendererLoader | RendererRegistration>
  /** Type (or loader) to render undetectable input with instead of failing. */
  fallback?: AnyDocType | RendererLoader
  /** Headers / credentials for URL sources, or a function that signs each URL. */
  fetchOptions?: FetchOptions
  /** Scrollable viewport with page navigation, zoom, gestures and keyboard shortcuts. Default `false` (a plain stack). */
  pagination?: boolean
  /** Initial layout when `pagination` is on. Default `'paged'`. */
  initialViewMode?: ViewMode
  /** Zoom after load: a factor, `'fit-width'` or `'auto'` (default). */
  initialZoom?: number | 'fit-width' | 'auto'
  /** Pinch / Ctrl+wheel zoom and swipe to flip pages. Default `true`. */
  gestures?: boolean
  /** Height of the viewport when `pagination` is on. Number = px. Default `'80vh'`. */
  height?: number | string
  /** Repeated text over every page. Changing it repaints in place; it never reloads. */
  watermark?: string | WatermarkOptions
  /** Keyboard shortcuts (page keys, zoom, print, fullscreen) while focus is in the viewer. Default `true`. */
  keyboardShortcuts?: boolean
  /** Accessible name of the viewer region. Default: the document's file name, else `labels.documentLabel`. */
  ariaLabel?: string
  /** Alternative text of an image document (`<img alt>`); `''` marks it decorative. Changing it reloads the document. */
  alt?: string
  /** Highlights and comments over a PDF (off unless `annotate.enabled`). Changing it reloads the document, the annotations stay. */
  annotate?: AnnotateOptions
  /** The annotations to show: taken over when its content changes and with each new source (see the React `annotations` prop). */
  annotations?: readonly Annotation[]
  /** Called after every change the user (or the annotation methods) makes, with the whole list. */
  onAnnotationsChange?: (list: Annotation[], change: AnnotationChange) => void
  /** PDF forms: called after the reader changes a field, with every field's value keyed by name. */
  onFormChange?: (values: Record<string, PdfFormValue>) => void
  /** `'light'`, `'dark'` or `'auto'` (follows the OS). */
  theme?: 'light' | 'dark' | 'auto'
  /** CSP nonce for the stylesheets the viewer injects. */
  styleNonce?: string
  /** Translate any string the viewer prints. A change in the renderer strings reloads the document. */
  labels?: Partial<MountLabels>
  /**
   * Draw the built-in loading, error and password states. Default `true`. Turn it off to draw your own from the
   * `statechange` events (an encrypted PDF then needs a `pdf.password` option).
   */
  statusOverlay?: boolean
  onLoad?: (meta: RenderMeta) => void
  onError?: (error: Error) => void
  onWarning?: (warning: RenderWarning) => void
  onProgress?: (loaded: number, total?: number) => void
  onPageChange?: (page: number, total: number) => void
  onSelectionChange?: (selection: DocumentSelection | null) => void
  /** Every state change (status, page, zoom, search, ...). */
  onStateChange?: (state: ViewerState) => void
  /** Called with the controller when it is created, and with `null` when it is destroyed. */
  onController?: (controller: ViewerController | null) => void
}

/**
 * The controller's operations, safe to call at any time: before the document has loaded they do nothing
 * or return the idle state.
 */
export interface ViewerApi
  extends Pick<
    ViewerController,
    | 'goToPage'
    | 'nextPage'
    | 'prevPage'
    | 'getPage'
    | 'getPageCount'
    | 'setZoom'
    | 'zoomIn'
    | 'zoomOut'
    | 'resetZoom'
    | 'fitWidth'
    | 'fitPage'
    | 'rotate'
    | 'setRotation'
    | 'setViewMode'
    | 'toggleViewMode'
    | 'search'
    | 'findNext'
    | 'findPrev'
    | 'clearSearch'
    | 'print'
    | 'download'
    | 'getOutline'
    | 'goToOutlineItem'
    | 'getText'
    | 'getSelection'
    | 'getAnnotations'
    | 'setAnnotations'
    | 'addAnnotation'
    | 'updateAnnotation'
    | 'removeAnnotation'
    | 'setAnnotationTool'
    | 'getFormFields'
    | 'getFormValues'
    | 'setFormValues'
    | 'getFilledBytes'
    | 'getState'
    | 'subscribe'
  > {
  /** Toggle fullscreen on the viewer's root. No-op without `pagination`; a refused request is swallowed. */
  toggleFullscreen(): Promise<void>
  /** The underlying controller (null while nothing is mounted or no document was given). */
  getController(): ViewerController | null
  /** The viewer's root element (null while nothing is mounted). */
  getElement(): HTMLElement | null
}

export interface ViewerMount {
  /** Apply a full new set of options; reloads the document only when something that affects it changed. */
  update(options: MountOptions): void
  readonly api: ViewerApi
  destroy(): void
}

/** What {@link createViewerApi} needs from its owner. */
export interface ViewerApiSource {
  controller(): ViewerController | null
  element(): HTMLElement | null
  fullscreen(): Promise<void>
  idleState(): ViewerState
}

/** A stable facade whose methods read the controller at CALL time, so it can be created before anything is mounted. */
export function createViewerApi(owner: ViewerApiSource): ViewerApi {
  const c = () => owner.controller()
  return {
    goToPage: (n) => c()?.goToPage(n),
    nextPage: () => c()?.nextPage(),
    prevPage: () => c()?.prevPage(),
    getPage: () => c()?.getPage() ?? 1,
    getPageCount: () => c()?.getPageCount() ?? 1,
    setZoom: (z) => c()?.setZoom(z),
    zoomIn: () => c()?.zoomIn(),
    zoomOut: () => c()?.zoomOut(),
    resetZoom: () => c()?.resetZoom(),
    fitWidth: () => c()?.fitWidth(),
    fitPage: () => c()?.fitPage(),
    rotate: (d) => c()?.rotate(d),
    setRotation: (r) => c()?.setRotation(r),
    setViewMode: (m) => c()?.setViewMode(m),
    toggleViewMode: () => c()?.toggleViewMode(),
    search: (q, o) => c()?.search(q, o) ?? Promise.resolve(0),
    findNext: () => c()?.findNext() ?? Promise.resolve(),
    findPrev: () => c()?.findPrev() ?? Promise.resolve(),
    clearSearch: () => c()?.clearSearch(),
    print: () => c()?.print(),
    download: (name) => c()?.download(name),
    getOutline: () => c()?.getOutline() ?? Promise.resolve([]),
    goToOutlineItem: (item) => c()?.goToOutlineItem(item) ?? Promise.resolve(),
    getText: (o) => c()?.getText(o) ?? Promise.resolve(''),
    getSelection: () => c()?.getSelection() ?? null,
    getAnnotations: () => c()?.getAnnotations() ?? [],
    setAnnotations: (list) => c()?.setAnnotations(list) ?? { loaded: 0, skipped: list.length },
    addAnnotation: (a) => c()?.addAnnotation(a) ?? null,
    updateAnnotation: (id, patch) => c()?.updateAnnotation(id, patch) ?? null,
    removeAnnotation: (id) => c()?.removeAnnotation(id) ?? false,
    setAnnotationTool: (tool) => c()?.setAnnotationTool(tool),
    getFormFields: () => c()?.getFormFields() ?? Promise.resolve([]),
    getFormValues: () => c()?.getFormValues() ?? Promise.resolve({}),
    setFormValues: (values) => c()?.setFormValues(values) ?? Promise.resolve(),
    getFilledBytes: () => c()?.getFilledBytes() ?? Promise.reject(new Error('No document is loaded.')),
    getState: () => c()?.getState() ?? owner.idleState(),
    subscribe: (l) => c()?.subscribe(l) ?? (() => {}),
    toggleFullscreen: () => owner.fullscreen(),
    getController: c,
    getElement: () => owner.element(),
  }
}

/** The names of the {@link ViewerApi} methods that simply forward to the controller (the web component defines these). */
export const VIEWER_API_METHODS = [
  'goToPage',
  'nextPage',
  'prevPage',
  'getPage',
  'getPageCount',
  'setZoom',
  'zoomIn',
  'zoomOut',
  'resetZoom',
  'fitWidth',
  'fitPage',
  'rotate',
  'setRotation',
  'setViewMode',
  'toggleViewMode',
  'search',
  'findNext',
  'findPrev',
  'clearSearch',
  'print',
  'download',
  'getOutline',
  'goToOutlineItem',
  'getText',
  'getSelection',
  'getAnnotations',
  'setAnnotations',
  'addAnnotation',
  'updateAnnotation',
  'removeAnnotation',
  'setAnnotationTool',
  'getFormFields',
  'getFormValues',
  'setFormValues',
  'getFilledBytes',
  'getState',
  'subscribe',
  'toggleFullscreen',
  'getController',
  'getElement',
] as const satisfies readonly (keyof ViewerApi)[]

/**
 * Serialize per-format tuning by VALUE so a fresh object literal on every update (`pdf: { scale: 2 }`) does not
 * reload the document while a real change does. Functions are left out.
 */
export function tuningKey(tuning: RenderTuning): string {
  return JSON.stringify(tuning, (_k, v) => (typeof v === 'function' ? undefined : v))
}

const SHELL_CSS = `
.odv-pg-root{position:relative;display:flex;flex-direction:column;border-radius:10px;overflow:hidden;
  container-type:inline-size;container-name:odvpg;
  border:1px solid var(--odv-border,#e6e6e9);background:var(--odv-toolbar-bg,#fff);color:var(--odv-fg,#1d1d1f)}
.odv-pg-root:fullscreen{border-radius:0!important;border:0}
.odv-pg-root:fullscreen>.odv-pg-body{height:auto!important}
.odv-pg-body{position:relative;display:flex;flex:1 1 auto;min-height:0}
.odv-pg-body>.odv-pg-stage{flex:1 1 auto;min-width:0}
.odv-pg-stage{position:relative;overflow:auto;outline:none;display:flex;flex-direction:column;
  align-items:safe center;gap:14px;padding:18px;box-sizing:border-box;background:var(--odv-bg,#f4f4f6);
  scroll-behavior:smooth;overscroll-behavior:contain;height:100%}
.odv-pg-stage>div{max-width:100%}
.odv-pg-stage .pptx-preview-slide-wrapper,.odv-pg-stage .odv-pdf-page,.odv-pg-stage section{
  box-shadow:var(--odv-page-shadow,0 1px 3px rgba(0,0,0,.12),0 6px 16px rgba(0,0,0,.06))!important}
.odv-loading{padding:16px;color:var(--odv-fg-muted,#666);font-family:var(--odv-font,system-ui,sans-serif)}
.odv-error{padding:16px;color:var(--odv-error,#b00020);font-family:var(--odv-font,system-ui,sans-serif);white-space:pre-wrap}
.odv-pw{display:flex;flex-direction:column;gap:10px;max-width:360px;padding:20px 22px;border-radius:10px;
  background:var(--odv-toolbar-bg,#fff);border:1px solid var(--odv-border,#ececef);box-shadow:0 8px 24px rgba(0,0,0,.12);
  font:500 13px/1.4 var(--odv-font,system-ui,sans-serif);color:var(--odv-fg,#1d1d1f)}
.odv-pw-title{margin:0;font-weight:600}
.odv-pw-error{margin:0;color:var(--odv-error,#b00020)}
.odv-pw-row{display:flex;gap:6px}
.odv-pw-input{flex:1 1 auto;min-width:0;height:32px;padding:0 10px;border:1px solid var(--odv-input-border,#dcdce0);border-radius:7px;
  font:inherit;color:var(--odv-fg,#1d1d1f);background:var(--odv-input-bg,#fff);outline:none;box-sizing:border-box}
.odv-pw-input:focus{border-color:var(--odv-accent,#3b82f6);box-shadow:0 0 0 3px var(--odv-accent-ring,rgba(59,130,246,.18))}
.odv-pw-btn{height:32px;padding:0 12px;border:1px solid var(--odv-input-border,#dcdce0);border-radius:7px;cursor:pointer;
  background:var(--odv-toolbar-bg,#fff);color:var(--odv-fg,#1d1d1f);font:600 13px/1 inherit}
.odv-pw-primary{background:var(--odv-accent,#3b82f6);border-color:var(--odv-accent,#3b82f6);color:#fff}
@container odvpg (max-width: 440px){
  .odv-pg-stage{padding:10px;gap:10px}
}
`

/** What the `annotations` option says, as a string, so two arrays with the same content are the same value. */
function annotationsKey(list: unknown): string | null {
  if (list === undefined) return null
  try {
    return JSON.stringify(list)
  } catch {
    return 'unserializable'
  }
}

/** A usable `initialZoom`: 'auto', 'fit-width' or a positive number; anything else (0, NaN, '') counts as not set. */
function validZoom(zoom: MountOptions['initialZoom'] | string): MountOptions['initialZoom'] {
  if (zoom === 'auto' || zoom === 'fit-width') return zoom
  return typeof zoom === 'number' && Number.isFinite(zoom) && zoom > 0 ? zoom : undefined
}

interface PasswordRequest {
  reason: 'need' | 'incorrect'
  resolve: (value: string | null) => void
}

/**
 * Mount a viewer into `container`. The shell is added as a child of `container` (anything else in it stays);
 * `destroy()` removes it again. Safe to call only in a browser (it needs the DOM), but importing this module is
 * safe anywhere.
 */
export function mountViewer(container: HTMLElement, initial: MountOptions = {}): ViewerMount {
  const doc = container.ownerDocument
  let opts: MountOptions = {}
  let destroyed = false

  let root!: HTMLElement
  let body: HTMLElement | null = null
  let stage: HTMLElement | null = null
  let host!: HTMLElement
  let overlay!: HTMLElement
  let builtFor: boolean | null = null

  let controller: ViewerController | null = null
  let unsubscribe: (() => void) | undefined
  let state: ViewerState = initialViewerState()
  let pw: PasswordRequest | null = null
  let overlayKey = ''

  // What the current controller / document was created or loaded with, to decide what a new `update` must redo.
  let loadedKey: string | null = null
  let appliedWatermark = 'null'

  const labels = (): MountLabels => ({ ...DEFAULT_MOUNT_LABELS, ...opts.labels })
  const paginated = () => opts.pagination === true
  const hasSource = () => opts.source != null

  function promptForPassword(reason: 'need' | 'incorrect'): Promise<string | null> {
    // A new request supersedes (cancels) one still waiting.
    pw?.resolve(null)
    return new Promise<string | null>((resolve) => {
      pw = { reason, resolve }
      paintOverlay()
    })
  }

  function settlePassword(value: string | null): void {
    const request = pw
    pw = null
    request?.resolve(value)
    paintOverlay()
  }

  // --- DOM ------------------------------------------------------------------

  function build(): void {
    const pagination = paginated()
    if (builtFor === pagination) return
    builtFor = pagination
    root?.remove()
    ensureStyles('odv-theme', THEME_CSS, { nonce: opts.styleNonce })
    ensureStyles('odv-shell', SHELL_CSS, { nonce: opts.styleNonce })

    root = doc.createElement('div')
    host = doc.createElement('div')
    host.style.width = '100%'
    overlay = doc.createElement('div')
    overlay.style.cssText = 'position:absolute;inset:0;display:flex;align-items:center;justify-content:center'
    overlayKey = ''

    if (!pagination) {
      root.style.position = 'relative'
      root.append(host, overlay)
      body = stage = null
    } else {
      root.className = 'odv-pg-root'
      body = doc.createElement('div')
      body.className = 'odv-pg-body'
      stage = doc.createElement('div')
      stage.className = 'odv-pg-stage'
      stage.tabIndex = 0
      stage.setAttribute('role', 'document')
      stage.addEventListener('keydown', onKeyDown)
      stage.append(host, overlay)
      body.append(stage)
      root.append(body)
    }
    container.append(root)
  }

  function paintRoot(): void {
    const status = state.status
    const shown = hasSource() ? (status === 'idle' ? 'loading' : status) : 'idle'
    root.dataset.state = shown
    // The viewer is one labelled region: the caller's name, else the file name, else "Document".
    root.setAttribute('role', 'region')
    root.setAttribute('aria-label', opts.ariaLabel ?? (status === 'loaded' && state.filename ? state.filename : labels().documentLabel))
    root.setAttribute('aria-busy', String(hasSource() && status === 'loading'))
    if (opts.theme) root.dataset.odvTheme = opts.theme
    else delete root.dataset.odvTheme
    host.style.opacity = status === 'loaded' || !hasSource() ? '1' : '0'
    if (!paginated()) root.style.minHeight = status === 'loaded' || !hasSource() ? '' : '120px'
    if (body) {
      const h = opts.height ?? '80vh'
      body.style.height = typeof h === 'number' ? `${h}px` : h
    }
  }

  function paintOverlay(): void {
    if (!overlay) return
    const t = labels()
    let key = 'none'
    let render: (() => void) | null = null
    const status = state.status
    if (opts.statusOverlay !== false && hasSource() && status !== 'loaded') {
      if (status === 'error' && state.error) {
        const message = t.error(state.error.message)
        key = `error:${message}`
        render = () => {
          const el = doc.createElement('div')
          el.className = 'odv-error'
          el.setAttribute('role', 'alert')
          el.textContent = message
          overlay.replaceChildren(el)
        }
      } else if (pw && status === 'loading') {
        const request = pw
        key = `password:${request.reason}:${t.passwordTitle}`
        render = () => overlay.replaceChildren(passwordForm(request, t))
      } else {
        const p = state.progress
        const text = p?.total ? t.loadingProgress(Math.min(100, Math.round((p.loaded / p.total) * 100))) : t.loading
        key = `loading:${text}`
        render = () => {
          const el = doc.createElement('div')
          el.className = 'odv-loading'
          el.setAttribute('role', 'status')
          el.setAttribute('aria-live', 'polite')
          el.textContent = text
          overlay.replaceChildren(el)
        }
      }
    }
    if (key === overlayKey) return
    overlayKey = key
    if (render) render()
    else overlay.replaceChildren()
    overlay.style.display = render ? 'flex' : 'none'
  }

  function passwordForm(request: PasswordRequest, t: MountLabels): HTMLElement {
    const form = doc.createElement('form')
    form.className = 'odv-pw'
    const title = doc.createElement('p')
    title.className = 'odv-pw-title'
    title.textContent = t.passwordTitle
    form.append(title)
    if (request.reason === 'incorrect') {
      const err = doc.createElement('p')
      err.className = 'odv-pw-error'
      err.setAttribute('role', 'alert')
      err.textContent = t.passwordIncorrect
      form.append(err)
    }
    const row = doc.createElement('div')
    row.className = 'odv-pw-row'
    const input = doc.createElement('input')
    input.type = 'password'
    input.className = 'odv-pw-input'
    input.placeholder = t.passwordPlaceholder
    input.setAttribute('aria-label', t.passwordPlaceholder)
    input.autocomplete = 'current-password'
    const ok = doc.createElement('button')
    ok.type = 'submit'
    ok.className = 'odv-pw-btn odv-pw-primary'
    ok.textContent = t.passwordSubmit
    const cancel = doc.createElement('button')
    cancel.type = 'button'
    cancel.className = 'odv-pw-btn'
    cancel.textContent = t.passwordCancel
    cancel.addEventListener('click', () => settlePassword(null))
    row.append(input, ok, cancel)
    form.append(row)
    form.addEventListener('submit', (e) => {
      e.preventDefault()
      settlePassword(input.value)
    })
    queueMicrotask(() => input.focus())
    return form
  }

  function onKeyDown(e: KeyboardEvent): void {
    // The same rules as the React component: shortcuts can be turned off; an IME composition owns its keys; plain
    // keys typed in a field or text widget are not shortcuts, but Ctrl/Cmd + P and zoom work there too.
    if (!controller || opts.keyboardShortcuts === false || e.defaultPrevented) return
    const mod = e.ctrlKey || e.metaKey
    if (isComposingEvent(e) || (!mod && isTypingEvent(e))) return
    const caps = state.capabilities
    const consume = () => {
      e.preventDefault()
      e.stopPropagation()
    }
    if (mod && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'p') {
      // Print just the document; otherwise leave the browser's page print.
      if (caps.print) {
        consume()
        if (!e.repeat) controller.print()
      }
      return
    }
    if (!mod && !e.altKey && !e.shiftKey && e.key === 'f') {
      if (state.status === 'loaded' && doc.fullscreenEnabled) {
        consume()
        if (!e.repeat) void toggleFullscreen()
      }
      return
    }
    if (controller.handleKeyDown(e)) e.stopPropagation()
  }

  async function toggleFullscreen(): Promise<void> {
    if (!paginated() || !root || !doc.fullscreenEnabled) return
    try {
      if (doc.fullscreenElement === root) await doc.exitFullscreen()
      else await root.requestFullscreen()
    } catch {
      /* refused (no user gesture, permissions policy): leave the layout as is */
    }
  }

  // --- Controller -----------------------------------------------------------

  function dropController(): void {
    if (!controller) return
    unsubscribe?.()
    unsubscribe = undefined
    const old = controller
    controller = null
    old.destroy()
    opts.onController?.(null)
  }

  function ensureController(carriedZoom?: number): ViewerController {
    if (controller) return controller
    const created = createViewer({
      host,
      scrollElement: stage ?? undefined,
      pagination: paginated(),
      initialViewMode: opts.initialViewMode ?? 'paged',
      initialZoom: carriedZoom ?? validZoom(opts.initialZoom) ?? 'auto',
      gestures: opts.gestures ?? true,
      onLoad: (m) => opts.onLoad?.(m),
      onError: (e) => opts.onError?.(e),
      onWarning: (w) => opts.onWarning?.(w),
      onPageChange: (p, t) => opts.onPageChange?.(p, t),
      onProgress: (l, t) => opts.onProgress?.(l, t),
      onSelectionChange: (s) => opts.onSelectionChange?.(s),
      watermark: opts.watermark,
      messages: opts.labels,
      keyboardShortcuts: opts.keyboardShortcuts,
      alt: opts.alt,
      annotate: opts.annotate,
      annotations: opts.annotations,
      onAnnotationsChange: (list, change) => opts.onAnnotationsChange?.(list, change),
      onFormChange: (values) => opts.onFormChange?.(values),
    })
    controller = created
    builtShortcuts = opts.keyboardShortcuts !== false
    appliedWatermark = JSON.stringify(opts.watermark ?? null)
    unsubscribe = created.subscribe((next) => {
      state = next
      paintRoot()
      paintOverlay()
      opts.onStateChange?.(next)
    })
    opts.onController?.(created)
    return created
  }

  /** What makes the document load again: the same things as the React component (callbacks are not among them). */
  function computeLoadKey(): string {
    return [
      tuningKey({ pdf: opts.pdf, pptx: opts.pptx, docx: opts.docx, csv: opts.csv, xlsx: opts.xlsx, tiff: opts.tiff, html: opts.html, code: opts.code, limits: opts.limits }),
      messagesKey(opts.labels),
      String(opts.type ?? ''),
      String(opts.theme ?? ''),
      String(opts.initialViewMode ?? ''),
      String(validZoom(opts.initialZoom) ?? ''),
      String(opts.gestures ?? ''),
      String(opts.alt ?? ''),
      JSON.stringify(opts.annotate ?? null),
    ].join('|')
  }

  let loadedSource: unknown
  /** The `keyboardShortcuts` the controller was created with (a controller option is fixed at creation). */
  let builtShortcuts = true
  /** What the `annotations` option said the last time it was applied (compared by content). */
  let appliedAnnotations: string | null = null

  function apply(): void {
    if (opts.styleNonce) setStyleNonce(opts.styleNonce)
    // Flipping `pagination` changes the DOM shape, so the controller is rebuilt (keeping a numeric zoom, like React).
    const shapeChanged = (builtFor !== null && builtFor !== paginated()) || (!!controller && builtShortcuts !== (opts.keyboardShortcuts !== false))
    let carriedZoom: number | undefined
    if (shapeChanged && controller) {
      carriedZoom = controller.getState().zoom
      dropController()
    }
    build()

    if (!hasSource()) {
      // Nothing to show: release the engine and empty the stage.
      loadedKey = null
      loadedSource = undefined
      const hadController = !!controller
      if (controller) dropController()
      state = initialViewerState({ initialViewMode: opts.initialViewMode })
      pw?.resolve(null)
      pw = null
      host.replaceChildren()
      paintRoot()
      paintOverlay()
      // The controller was unsubscribed before it reset, so report the idle state ourselves.
      if (hadController) opts.onStateChange?.(state)
      return
    }

    const fresh = !controller
    const c = ensureController(carriedZoom)
    const key = computeLoadKey()
    const newSource = opts.source !== loadedSource
    const needsLoad = fresh || newSource || key !== loadedKey
    const watermarkKey = JSON.stringify(opts.watermark ?? null)
    if (!fresh && watermarkKey !== appliedWatermark) {
      appliedWatermark = watermarkKey
      c.setWatermark(opts.watermark)
    }
    paintRoot()
    paintOverlay()
    if (!needsLoad) {
      applyAnnotations(c)
      return
    }
    // The list belongs to a document: handed over with the first load of each source, not with a reload for another
    // reason, which keeps what the user did.
    if (fresh || newSource) appliedAnnotations = annotationsKey(opts.annotations)
    loadedKey = key
    loadedSource = opts.source
    const { pdf, pptx, docx, csv, xlsx, tiff, html, code, limits, fetchOptions, theme, renderers, fallback, labels: messages, type, annotate, alt } = opts
    // Unless the app supplies `pdf.password`, an encrypted PDF asks the user through an inline form.
    // Without the overlay there is nowhere to show the form, so an encrypted PDF takes the normal error path instead.
    const pdfWithPrompt = pdf?.password || opts.statusOverlay === false ? pdf : { ...pdf, password: promptForPassword }
    // A password prompt still open for the previous document must not leak into this one.
    pw?.resolve(null)
    pw = null
    c.load(opts.source as DocSource, {
      type,
      pdf: pdfWithPrompt,
      pptx,
      docx,
      csv,
      xlsx,
      tiff,
      html,
      code,
      limits,
      fetchOptions,
      theme,
      renderers,
      fallback,
      messages,
      annotate,
      alt,
      ...((fresh || newSource) && opts.annotations !== undefined ? { annotations: opts.annotations } : {}),
    }).catch(() => {
      /* surfaced through state + onError */
    })
  }

  /**
   * The `annotations` option is applied when its CONTENT changes from what it was the last time (never because the
   * viewer's own list differs, which would undo the user's edits), and only if that is not already what is shown.
   */
  function applyAnnotations(c: ViewerController): void {
    const list = opts.annotations
    if (list === undefined) return
    const key = annotationsKey(list)
    if (key === appliedAnnotations) return
    appliedAnnotations = key
    if (!Array.isArray(list)) {
      const w = invalidWarning(1, ['annotations must be an array'])
      if (w) opts.onWarning?.(w)
      c.setAnnotations([])
      return
    }
    const wanted = parseAnnotationsLoose(list).annotations
    if (JSON.stringify(wanted) !== JSON.stringify(c.getAnnotations())) c.setAnnotations(list)
  }

  const api = createViewerApi({
    controller: () => controller,
    element: () => (destroyed ? null : root ?? null),
    fullscreen: toggleFullscreen,
    idleState: () => initialViewerState({ initialViewMode: opts.initialViewMode }),
  })

  const mount: ViewerMount = {
    update(next) {
      if (destroyed) return
      opts = next
      apply()
    },
    api,
    destroy() {
      if (destroyed) return
      destroyed = true
      pw?.resolve(null)
      pw = null
      dropController()
      stage?.removeEventListener('keydown', onKeyDown)
      root?.remove()
    },
  }
  mount.update(initial)
  return mount
}
