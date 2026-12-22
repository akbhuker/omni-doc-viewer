'use client'

import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactElement,
  type ReactNode,
} from 'react'
import { initialViewerState } from '../core/viewer/controller'
import type {
  DocumentSelection,
  LoadProgress,
  SelectionRect,
  ViewerController,
  ViewerState,
  ViewMode,
} from '../core/viewer/types'
import {
  type AnyDocType,
  type DocSource,
  type FetchOptions,
  type RendererLoader,
  type RendererRegistration,
  type RenderMeta,
  type RenderTuning,
  type RenderWarning,
  type PdfFormValue,
  type WatermarkOptions,
} from '../core/types'
import { setStyleNonce } from '../core/styles'
import type { Annotation, AnnotateOptions, AnnotationChange } from '../core/annotate/types'
import { DEFAULT_LABELS, type DocViewerLabels } from './labels'
import { Outline } from './Outline'
import { PasswordPrompt } from './PasswordPrompt'
import { SearchBar } from './SearchBar'
import { Thumbnails } from './Thumbnails'
import { Toolbar, type ToolbarItem } from './Toolbar'
import { useViewerStyles } from './styles'
import { isComposingEvent, isTypingEvent } from '../core/viewer/keys'
import { SR_ONLY_STYLE, useAnnouncements } from './useAnnouncements'
import { useViewer } from './useViewer'

export type { ViewMode, LoadProgress, ViewerState, ToolbarItem, DocViewerLabels, DocumentSelection, SelectionRect }

/** What a custom `renderToolbar` receives. */
export interface ToolbarRenderContext {
  state: ViewerState
  /** The viewer's imperative API (same object as the `ref` handle). */
  controller: ViewerHandle
  labels: DocViewerLabels
  /** The built-in toolbar, so you can wrap or extend it. */
  defaultToolbar: ReactNode
}

export interface DocViewerProps extends RenderTuning {
  /** The document to display: URL string, File, Blob, ArrayBuffer, Uint8Array, Response or { base64 }. */
  source: DocSource
  /** Optional format override; skips auto-detection. */
  type?: AnyDocType
  /** Custom renderers / overrides for this viewer (see `registerRenderer` for app-wide ones). */
  renderers?: Record<string, RendererLoader | RendererRegistration>
  /** Type (or loader) to render undetectable input with instead of failing. */
  fallback?: AnyDocType | RendererLoader
  /**
   * Headers / credentials for URL sources (auth-gated files, S3 signed URLs).
   * A function receives the URL and returns the `RequestInit` (e.g. to sign it).
   */
  fetchOptions?: FetchOptions
  /** Download progress. `total` is undefined when the size is unknown. */
  onProgress?: (loaded: number, total?: number) => void
  /**
   * Shown while the engine and document load. Pass a function to render
   * download progress: `(progress) => <Bar value={progress?.loaded} max={progress?.total} />`.
   */
  loading?: ReactNode | ((progress: LoadProgress | undefined) => ReactNode)
  /** Render prop for the error state. Defaults to a simple message. */
  errorFallback?: (error: Error) => ReactNode
  /** Called once the document has rendered. */
  onLoad?: (meta: RenderMeta) => void
  /** Called if rendering fails. */
  onError?: (error: Error) => void
  /** Called for recoverable problems the renderer worked around (diagnostics). */
  onWarning?: (warning: RenderWarning) => void
  /**
   * Enable the page navigation chrome: a toolbar with prev/next, a "current /
   * total" indicator you can type into to jump, a continuous⇄paged toggle and
   * zoom controls — all inside a scrollable viewport (vertical and horizontal).
   * When `false` (default) the document renders as a plain continuous stack.
   */
  pagination?: boolean
  /** Initial layout when `pagination` is on. Default `'paged'` (one page at a time). */
  initialViewMode?: ViewMode
  /**
   * Zoom after load: a factor (honoured literally), `'fit-width'`, or `'auto'`
   * (fit width only when the page is wider than the viewer, never enlarging).
   * Default `'auto'`.
   */
  initialZoom?: number | 'fit-width' | 'auto'
  /**
   * Touch/trackpad gestures on the viewport: pinch and Ctrl/⌘+wheel to zoom,
   * horizontal swipe to flip pages in paged mode. Default `true`.
   */
  gestures?: boolean
  /**
   * Height of the scrollable viewport when `pagination` is on. Number = px.
   * Default `'80vh'`. Has no effect when `pagination` is off.
   */
  height?: number | string
  /** Show the toolbar. Defaults to the value of `pagination`. */
  toolbar?: boolean
  /** Notified whenever the current page changes (1-based). */
  onPageChange?: (page: number, total: number) => void
  /**
   * Repeated, rotated text over every page (or the whole content of page-less
   * formats), also printed. A visual deterrent only: downloads are the
   * original file. Changing it repaints in place; it never reloads.
   */
  watermark?: string | WatermarkOptions
  /**
   * Called (debounced ~100 ms) when the user's text selection inside the
   * document changes: the selection (text, page, page-relative rects, DOM
   * range) or `null` once it collapses or leaves. Selections in the toolbar
   * or search box are not reported.
   */
  onSelectionChange?: (selection: DocumentSelection | null) => void
  /**
   * PDF forms: called after the reader changes a field, with the values of every field keyed by field
   * name (each keystroke in a text field, each click on a checkbox, radio button or choice). Not called
   * for `setFormValues()`. Turn forms off with `pdf={{ forms: false }}`.
   */
  onFormChange?: (values: Record<string, PdfFormValue>) => void
  /**
   * Highlights and comments over a PDF: `{ enabled: true }` turns them on (select text, pick Highlight or
   * Comment); also `readOnly`, `color` and `author`. Changing it reloads the document, the annotations stay.
   */
  annotate?: AnnotateOptions
  /**
   * The annotations to show (saved ones). When this changes to a list that differs from the viewer's own, the
   * viewer takes it over; feeding `onAnnotationsChange` back into this prop is a no-op.
   */
  annotations?: readonly Annotation[]
  /** Called after every change the user (or `addAnnotation` / `updateAnnotation` / `removeAnnotation`) makes, with the whole list. */
  onAnnotationsChange?: (list: Annotation[], change: AnnotationChange) => void
  /**
   * Colour theme: `'light'`, `'dark'`, or `'auto'` (follows the OS). Sets
   * `data-odv-theme` on the root; override any `--odv-*` token in CSS.
   */
  theme?: 'light' | 'dark' | 'auto'
  /** CSP nonce for the stylesheets the viewer injects. */
  styleNonce?: string
  /**
   * Translate / override any user-visible string: the toolbar, search bar and
   * password prompt, and the text renderers print on the page. Changing the
   * renderer strings reloads the document (they are baked into its DOM);
   * toolbar-only changes never do.
   */
  labels?: Partial<DocViewerLabels>
  /** Hide individual toolbar sections, e.g. `{ print: false, download: false }`. */
  toolbarItems?: Partial<Record<ToolbarItem, boolean>>
  /** Extra controls rendered inside the toolbar's action group. */
  toolbarExtra?: ReactNode
  /** Replace (or wrap — `ctx.defaultToolbar`) the built-in toolbar. */
  renderToolbar?: (ctx: ToolbarRenderContext) => ReactNode
  /**
   * Page-thumbnail sidebar (toggle in the toolbar). `true`, or options:
   * `{ width?: number; defaultOpen?: boolean }`.
   */
  thumbnails?: boolean | { width?: number; defaultOpen?: boolean }
  /**
   * Document outline (table of contents) sidebar, toggled from the toolbar
   * when the document has one (PDF bookmarks, DOCX/Markdown headings, PPTX
   * slide titles, the EPUB table of contents). `true`, or options: `{ width?: number; defaultOpen?: boolean }`.
   * Only one sidebar is open at a time: it replaces the thumbnails.
   */
  outline?: boolean | { width?: number; defaultOpen?: boolean }
  /**
   * The viewer's keyboard shortcuts while focus is inside it (never global): PageUp/PageDown or n/p for the next and
   * previous page, Home/End for the first and last, arrows, `+` / `-` / `0` for zoom, Ctrl/Cmd+F for search (only
   * when focus is in the viewer; otherwise the browser's own find runs), Ctrl/Cmd+P, `f` for fullscreen and Escape to
   * close the open panel and return focus to its button. Never active while typing in a field. Set `false` to switch
   * them all off. Default `true`.
   */
  keyboardShortcuts?: boolean
  /**
   * Announce changes to screen readers through a polite live region: the document loaded (type, page count), the
   * page (debounced), the search result and a zoom the user asked for. The default error text is an alert of its
   * own; with a custom `errorFallback` the error is announced assertively here. Default `true`.
   */
  announcements?: boolean
  /**
   * Accessible name of the viewer region. Default: the document's file name, else the `documentLabel` label
   * ("Document").
   */
  ariaLabel?: string
  /**
   * Alternative text of an image document. Default: the file name. Pass `''` for a decorative image. Changing it
   * reloads the document.
   */
  alt?: string
  className?: string
  style?: CSSProperties
}

/**
 * Imperative API available through `ref` — the same operations the toolbar
 * performs, for your own UI. Every method is safe to call before the document
 * has loaded (they no-op or return the idle state).
 */
export interface ViewerHandle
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
    | 'getFormFields'
    | 'getFormValues'
    | 'setFormValues'
    | 'getFilledBytes'
    | 'getAnnotations'
    | 'setAnnotations'
    | 'addAnnotation'
    | 'updateAnnotation'
    | 'removeAnnotation'
    | 'setAnnotationTool'
    | 'getState'
    | 'subscribe'
  > {
  /**
   * Toggle fullscreen on the viewer's root element. No-op without
   * `pagination` or when the browser can't do it; a refused request (no user
   * gesture, permissions policy) is swallowed.
   */
  toggleFullscreen(): Promise<void>
  /** The underlying framework-agnostic controller (null before mount). */
  getController(): ViewerController | null
  /** The root element (null before mount). */
  getElement(): HTMLElement | null
}

/**
 * Client-side document viewer for PDF / DOCX / XLSX / PPTX / images / text.
 *
 * SSR-safe: rendering is deferred to an effect, so it is inert on the server.
 * In Next.js App Router this works in a Client Component; if you hit a
 * bundler/SSR edge, wrap it with `dynamic(() => import(...), { ssr: false })`.
 *
 * Set `pagination` to get a full navigation experience — page-by-page or
 * continuous scrolling, jump-to-page, and zoom — over any paged format.
 */
export const DocViewer = forwardRef<ViewerHandle, DocViewerProps>(function DocViewer(
  {
    source,
    type,
    renderers,
    fallback,
    fetchOptions,
    onProgress,
    loading,
    errorFallback,
    onLoad,
    onError,
    onWarning,
    pagination = false,
    initialViewMode = 'paged',
    initialZoom = 'auto',
    gestures = true,
    height = '80vh',
    toolbar,
    onPageChange,
    onSelectionChange,
    onFormChange,
    watermark,
    annotate,
    annotations,
    onAnnotationsChange,
    theme,
    styleNonce,
    labels,
    toolbarItems,
    toolbarExtra,
    renderToolbar,
    thumbnails,
    outline,
    keyboardShortcuts = true,
    announcements = true,
    ariaLabel,
    alt,
    className,
    style,
    pdf,
    pptx,
    docx,
    csv,
    xlsx,
    tiff,
    html,
    code,
    limits,
  },
  ref,
): ReactElement {
  if (styleNonce) setStyleNonce(styleNonce)
  const t = { ...DEFAULT_LABELS, ...labels }

  // Built-in password prompt: unless the app supplies `pdf.password`, an
  // encrypted PDF asks the user through an inline form instead of failing.
  const [pwRequest, setPwRequest] = useState<{
    reason: 'need' | 'incorrect'
    resolve: (value: string | null) => void
  } | null>(null)
  const promptForPassword = useCallback(
    (reason: 'need' | 'incorrect') =>
      new Promise<string | null>((resolve) => setPwRequest({ reason, resolve })),
    [],
  )
  const pdfWithPrompt = pdf?.password ? pdf : { ...pdf, password: promptForPassword }
  const rootRef = useRef<HTMLDivElement | null>(null)
  const hostRef = useRef<HTMLDivElement | null>(null)
  const stageRef = useRef<HTMLDivElement | null>(null)

  // Hooks must run unconditionally — never after an early return.
  useViewerStyles(pagination || !!theme, styleNonce)

  // Set by the controller when the user zoomed (not for a re-fit), read by the announcements.
  const userZoomRef = useRef(false)
  const { controllerRef, state } = useViewer({
    hostRef,
    stageRef,
    source,
    type,
    renderers,
    fallback,
    fetchOptions,
    pagination,
    initialViewMode,
    onLoad,
    onError,
    onWarning,
    onPageChange,
    onSelectionChange,
    onFormChange,
    onProgress,
    watermark,
    annotate,
    annotations,
    onAnnotationsChange,
    pdf: pdfWithPrompt,
    pptx,
    docx,
    csv,
    xlsx,
    tiff,
    html,
    code,
    limits,
    theme,
    initialZoom,
    gestures,
    alt,
    keyboardShortcuts,
    onUserZoom: () => {
      userZoomRef.current = true
    },
    messages: labels,
  })
  // Errors are announced by the viewer's own error text (an alert); only a custom error UI needs the live region.
  const { politeRef, assertiveRef } = useAnnouncements(state, t, announcements, userZoomRef, !!errorFallback)

  // A stable facade whose methods read the controller ref at CALL time (never
  // during render). It doubles as the `ref` handle and the toolbar context.
  const handle = useMemo<ViewerHandle>(() => {
      const c = () => controllerRef.current
      const idle = () => initialViewerState({ initialViewMode })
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
        getFormFields: () => c()?.getFormFields() ?? Promise.resolve([]),
        getFormValues: () => c()?.getFormValues() ?? Promise.resolve({}),
        setFormValues: (values) => c()?.setFormValues(values) ?? Promise.resolve(),
        getFilledBytes: () => c()?.getFilledBytes() ?? Promise.reject(new Error('No document is loaded.')),
        getAnnotations: () => c()?.getAnnotations() ?? [],
        setAnnotations: (list) => c()?.setAnnotations(list) ?? { loaded: 0, skipped: list.length },
        addAnnotation: (a) => c()?.addAnnotation(a) ?? null,
        updateAnnotation: (id, patch) => c()?.updateAnnotation(id, patch) ?? null,
        removeAnnotation: (id) => c()?.removeAnnotation(id) ?? false,
        setAnnotationTool: (tool) => c()?.setAnnotationTool(tool),
        getState: () => c()?.getState() ?? idle(),
        subscribe: (l) => c()?.subscribe(l) ?? (() => {}),
        toggleFullscreen: async () => {
          const root = rootRef.current
          if (!pagination || !root || !document.fullscreenEnabled) return
          try {
            if (document.fullscreenElement === root) await document.exitFullscreen()
            else await root.requestFullscreen()
          } catch {
            /* refused (no user gesture, permissions policy): leave the layout as is */
          }
        },
        getController: c,
        getElement: () => rootRef.current,
      }
  }, [controllerRef, initialViewMode, pagination])
  useImperativeHandle(ref, () => handle, [handle])

  const [isFullscreen, setIsFullscreen] = useState(false)
  useEffect(() => {
    const onChange = () => setIsFullscreen(!!rootRef.current && document.fullscreenElement === rootRef.current)
    document.addEventListener('fullscreenchange', onChange)
    return () => document.removeEventListener('fullscreenchange', onChange)
  }, [])

  const status = state.status === 'idle' ? 'loading' : state.status
  const showToolbar = toolbar ?? pagination
  const caps = state.capabilities
  // Only ever true after a client-side load, so server and hydration markup agree.
  const canFullscreen = status === 'loaded' && !!document.fullscreenEnabled
  const showPassword = !!pwRequest && status === 'loading'
  // Controls that make no sense for this document are hidden; explicit
  // `toolbarItems` can only hide more, never show unsupported ones.
  const items: Partial<Record<ToolbarItem, boolean>> =
    status === 'loaded'
      ? {
          ...toolbarItems,
          pages: caps.paged && toolbarItems?.pages !== false,
          viewMode: caps.paged && toolbarItems?.viewMode !== false,
          zoom: caps.zoom && toolbarItems?.zoom !== false,
          fitWidth: caps.zoom && toolbarItems?.fitWidth !== false,
          fitPage: caps.zoom && toolbarItems?.fitPage !== false,
          print: caps.print && toolbarItems?.print !== false,
          annotate: caps.annotate && !annotate?.readOnly && toolbarItems?.annotate !== false,
        }
      : { ...toolbarItems }
  const [searchOpen, setSearchOpen] = useState(false)
  const canSearch = state.capabilities.search
  const thumbOpts = thumbnails && typeof thumbnails === 'object' ? thumbnails : {}
  const [thumbsOpen, setThumbsOpen] = useState(!!thumbnails && !!thumbOpts.defaultOpen)
  const showThumbs = !!thumbnails && thumbsOpen && status === 'loaded' && state.capabilities.thumbnails
  const outlineOpts = outline && typeof outline === 'object' ? outline : {}
  // One sidebar at a time; if both ask to start open, the thumbnails win.
  const [outlineOpen, setOutlineOpen] = useState(!!outline && !!outlineOpts.defaultOpen && !thumbsOpen)
  const showOutline = !!outline && outlineOpen && status === 'loaded' && caps.outline
  // Where focus goes back to when the find bar closes: the element that had focus when a keyboard shortcut opened it,
  // else its toolbar button, else the document. (The sidebars always return to their toolbar button.)
  const searchOpenerRef = useRef<HTMLElement | null>(null)
  // Panels opened from the toolbar take focus; one that starts open (`defaultOpen`) does not.
  const [focusSidebar, setFocusSidebar] = useState(false)
  const toolbarButton = (kind: 'search' | 'thumbnails' | 'outline'): HTMLElement | null =>
    rootRef.current?.querySelector<HTMLElement>(`[data-odv-btn="${kind}"]`) ?? null
  const restoreFocus = (kind: 'search' | 'thumbnails' | 'outline') => {
    const opener = kind === 'search' ? searchOpenerRef.current : null
    const target = opener?.isConnected ? opener : (toolbarButton(kind) ?? stageRef.current)
    target?.focus()
  }
  const toggleThumbs = () => {
    setOutlineOpen(false)
    setFocusSidebar(!thumbsOpen)
    setThumbsOpen((o) => !o)
  }
  const toggleOutline = () => {
    setThumbsOpen(false)
    setFocusSidebar(!outlineOpen)
    setOutlineOpen((o) => !o)
  }
  /** `restore`: the close came from the keyboard inside the panel, so focus must not be lost with it. */
  const closeSearch = (restore = true) => {
    setSearchOpen(false)
    controllerRef.current?.clearSearch()
    if (restore) restoreFocus('search')
    searchOpenerRef.current = null
  }
  const openSearch = (viaShortcut: boolean) => {
    const active = document.activeElement
    searchOpenerRef.current = viaShortcut && active instanceof HTMLElement && rootRef.current?.contains(active) ? active : null
    setSearchOpen(true)
  }
  const focusSearchField = () => {
    const input = rootRef.current?.querySelector<HTMLInputElement>('.odv-sb-input')
    input?.focus()
    input?.select()
  }

  const host = (
    <div ref={hostRef} style={{ width: '100%', opacity: status === 'loaded' ? 1 : 0 }} />
  )
  // The viewer is one labelled region: the caller's name, else the file name, else "Document".
  const regionName = ariaLabel ?? (status === 'loaded' && state.filename ? state.filename : t.documentLabel)
  const liveRegions = (
    <>
      <div ref={politeRef} role="status" aria-live="polite" aria-atomic="true" style={SR_ONLY_STYLE} />
      <div ref={assertiveRef} aria-live="assertive" aria-atomic="true" style={SR_ONLY_STYLE} />
    </>
  )

  const overlay =
    status !== 'loaded' ? (
      <div
        style={{
          position: 'absolute',
          inset: 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {status === 'error' && state.error ? (
          errorFallback ? (
            errorFallback(state.error)
          ) : (
            <DefaultError error={state.error} labels={t} />
          )
        ) : showPassword ? (
          <PasswordPrompt
            reason={pwRequest!.reason}
            labels={t}
            onSubmit={(value) => {
              pwRequest!.resolve(value)
              setPwRequest(null)
            }}
            onCancel={() => {
              pwRequest!.resolve(null)
              setPwRequest(null)
            }}
          />
        ) : typeof loading === 'function' ? (
          loading(state.progress)
        ) : (
          (loading ?? <DefaultLoading progress={state.progress} labels={t} />)
        )}
      </div>
    ) : null

  // --- Plain mode (backward compatible) -------------------------------------
  if (!pagination) {
    return (
      <div
        ref={rootRef}
        className={className}
        data-odv-theme={theme}
        role="region"
        aria-label={regionName}
        aria-busy={status === 'loading'}
        style={{
          position: 'relative',
          minHeight: status === 'loaded' ? undefined : 120,
          ...style,
        }}
      >
        {/* The host stays in the layout (so renderers can measure its real
            width — e.g. PPTX); we only fade it in once loaded. */}
        {host}
        {overlay}
        {liveRegions}
      </div>
    )
  }

  // Keyboard shortcuts, scoped to the viewer: the handler sits on the viewer's root, so it only ever sees keys while
  // focus is inside it. Widgets with their own arrow keys (toolbar, thumbnails, outline) consume those keys first.
  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!keyboardShortcuts || e.defaultPrevented) return
    const target = e.target as HTMLElement
    const mod = e.ctrlKey || e.metaKey
    const consume = () => {
      e.preventDefault()
      e.stopPropagation()
    }
    // Find: only a viewer with search takes Ctrl/Cmd+F (and only while focus is in it); otherwise the browser's find runs.
    if (mod && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'f') {
      if (!canSearch) return
      consume()
      if (searchOpen) focusSearchField()
      else openSearch(true)
      return
    }
    // An IME composition owns its keys; plain keys typed in a field (or any text widget) inside the viewer are not
    // shortcuts. Ctrl/Cmd + P and zoom still work there, so Ctrl+P prints the document, not the host page.
    if (isComposingEvent(e.nativeEvent)) return
    if (!mod && isTypingEvent(e.nativeEvent)) return
    if (e.key === 'Escape' && !mod && !e.altKey) {
      // A panel closes only with focus inside it (or the search bar from anywhere in the viewer): Escape is not
      // taken from the document when no panel is open.
      const inThumbs = !!target.closest?.('.odv-thumbs')
      const inOutline = !!target.closest?.('.odv-outline')
      if (inThumbs && showThumbs) {
        consume()
        setThumbsOpen(false)
        restoreFocus('thumbnails')
      } else if (inOutline && showOutline) {
        consume()
        setOutlineOpen(false)
        restoreFocus('outline')
      } else if (searchOpen && canSearch) {
        consume()
        closeSearch()
      }
      return
    }
    if (mod && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'p') {
      // Print just the document; otherwise leave the browser's page print.
      if (caps.print && toolbarItems?.print !== false) {
        consume()
        if (!e.repeat) controllerRef.current?.print()
      }
      return
    }
    if (!mod && !e.altKey && !e.shiftKey && e.key === 'f') {
      if (canFullscreen && toolbarItems?.fullscreen !== false) {
        consume()
        if (!e.repeat) void handle.toggleFullscreen()
      }
      return
    }
    if (['+', '=', '-', '0'].includes(e.key) && toolbarItems?.zoom === false) return
    // Page keys act on the document itself; elsewhere (toolbar, sidebars) they belong to the control that has focus.
    if (PAGE_KEYS.includes(e.key) && !stageRef.current?.contains(target) && target !== e.currentTarget) return
    if (controllerRef.current?.handleKeyDown(e.nativeEvent)) e.stopPropagation()
  }

  // --- Paginated mode -------------------------------------------------------
  const defaultToolbar = showToolbar ? (
    <Toolbar
      current={state.page}
      total={state.pageCount}
      zoom={state.zoom}
      viewMode={state.viewMode}
      disabled={status !== 'loaded'}
      onPrev={() => controllerRef.current?.prevPage()}
      onNext={() => controllerRef.current?.nextPage()}
      onJump={(n) => controllerRef.current?.goToPage(n)}
      onZoomIn={() => controllerRef.current?.zoomIn()}
      onZoomOut={() => controllerRef.current?.zoomOut()}
      onZoomReset={() => controllerRef.current?.resetZoom()}
      onFitWidth={() => controllerRef.current?.fitWidth()}
      onFitPage={() => controllerRef.current?.fitPage()}
      onDownload={() => controllerRef.current?.download()}
      onPrint={() => controllerRef.current?.print()}
      onToggleMode={() => controllerRef.current?.toggleViewMode()}
      onFullscreen={canFullscreen ? () => void handle.toggleFullscreen() : undefined}
      fullscreen={isFullscreen}
      onRotate={state.capabilities.rotate ? () => controllerRef.current?.rotate() : undefined}
      onSearch={canSearch ? () => (searchOpen ? closeSearch(false) : openSearch(false)) : undefined}
      searchOpen={searchOpen}
      onThumbnails={thumbnails && caps.thumbnails ? toggleThumbs : undefined}
      thumbnailsOpen={thumbsOpen}
      onOutline={outline && caps.outline ? toggleOutline : undefined}
      outlineOpen={outlineOpen}
      onAddNote={
        caps.annotate && !annotate?.readOnly
          ? () => controllerRef.current?.setAnnotationTool(state.annotationTool === 'note' ? 'select' : 'note')
          : undefined
      }
      addNoteActive={state.annotationTool === 'note'}
      labels={labels}
      items={items}
      extra={toolbarExtra}
      shortcuts={keyboardShortcuts}
    />
  ) : null
  return (
    <div
      ref={rootRef}
      className={`odv-pg-root${className ? ` ${className}` : ''}`}
      data-odv-theme={theme}
      role="region"
      aria-label={regionName}
      aria-busy={status === 'loading'}
      onKeyDown={onKeyDown}
      style={{
        position: 'relative',
        display: 'flex',
        flexDirection: 'column',
        borderRadius: 10,
        overflow: 'hidden',
        // Establish a container so the toolbar can adapt to the viewer's own
        // width (not the viewport) — works even when embedded in a sidebar.
        containerType: 'inline-size',
        containerName: 'odvpg',
        ...style,
      }}
    >
      {renderToolbar
        ? // `handle` is a stable facade; its methods only touch the controller ref
          // when invoked (event handlers), never during render.
          // eslint-disable-next-line react-hooks/refs
          renderToolbar({ state, controller: handle, labels: t, defaultToolbar })
        : defaultToolbar}
      {searchOpen && canSearch && (
        <SearchBar
          state={state.search}
          onQuery={(q) => void controllerRef.current?.search(q)}
          onOptionsChange={(o, q) => void controllerRef.current?.search(q, o)}
          onNext={() => void controllerRef.current?.findNext()}
          onPrev={() => void controllerRef.current?.findPrev()}
          onClose={() => closeSearch()}
          liveCount={!announcements}
          labels={{
            placeholder: t.searchPlaceholder,
            nextMatch: t.nextMatch,
            previousMatch: t.previousMatch,
            close: t.closeSearch,
            noMatches: t.noMatches,
            matchCase: t.matchCase,
            wholeWord: t.wholeWord,
            matches: t.matches,
          }}
        />
      )}
      <div className="odv-pg-body" style={{ height: typeof height === 'number' ? `${height}px` : height }}>
        {showThumbs && (
          <Thumbnails
            controllerRef={controllerRef}
            width={thumbOpts.width}
            label={t.thumbnails}
            pageLabel={t.pageLabel}
            listLabel={t.thumbnailsLabel}
            autoFocus={focusSidebar}
          />
        )}
        {showOutline && (
          <Outline controllerRef={controllerRef} width={outlineOpts.width} label={t.outline} autoFocus={focusSidebar} />
        )}
        <div
          ref={stageRef}
          tabIndex={0}
          role="document"
          className="odv-pg-stage"
          style={{ height: '100%' }}
        >
          {host}
          {overlay}
        </div>
      </div>
      {liveRegions}
    </div>
  )
})

const PAGE_KEYS = ['ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home', 'End']

function DefaultLoading({ progress, labels }: { progress?: LoadProgress; labels: DocViewerLabels }): ReactElement {
  const pct =
    progress && progress.total ? Math.min(100, Math.round((progress.loaded / progress.total) * 100)) : null
  return (
    <div
      className="odv-loading"
      style={{ padding: 16, color: 'var(--odv-fg-muted, #666)', fontFamily: 'var(--odv-font, system-ui, sans-serif)' }}
      role="status"
      aria-live="polite"
    >
      {pct !== null ? labels.loadingProgress(pct) : labels.loading}
    </div>
  )
}

function DefaultError({ error, labels }: { error: Error; labels: DocViewerLabels }): ReactElement {
  return (
    <div
      role="alert"
      className="odv-error"
      style={{
        padding: 16,
        color: 'var(--odv-error, #b00020)',
        fontFamily: 'var(--odv-font, system-ui, sans-serif)',
        whiteSpace: 'pre-wrap',
      }}
    >
      {labels.error(error.message)}
    </div>
  )
}
