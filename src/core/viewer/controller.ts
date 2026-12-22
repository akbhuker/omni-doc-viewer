import { renderDocument } from '../render'
import { resolveMessages } from '../messages'
import { type DocSource, type OutlineItem, type RenderResult, type SearchOptions } from '../types'
import { MAX_ZOOM, MIN_ZOOM, ZOOM_STEP } from './constants'
import { canLinkToSource, downloadDocument } from './download'
import { printDocument } from './print'
import { readSelection, trackSelection, type SelectionContext } from './selection'
import { createStore } from './store'
import { isComposingEvent, isTypingEvent } from './keys'
import { createWatermarkManager } from './watermark'
import { cloneAnnotation, invalidWarning, parseAnnotationList, parseAnnotationsLoose } from '../annotate/model'
import type { Annotation, AnnotationTool } from '../annotate/types'
import { domText, joinPages } from '../text-extract'
import type {
  LoadOverrides,
  Rotation,
  ViewMode,
  ViewerController,
  ViewerOptions,
  ViewerState,
} from './types'

const IDLE_SEARCH = { query: '', status: 'idle', total: 0, current: 0, caseSensitive: false, wholeWord: false } as const
const NO_CAPABILITIES = { paged: false, zoom: false, print: false, rotate: false, search: false, thumbnails: false, outline: false, rescale: false, forms: false, annotate: false } as const
/** Stage padding (px per side pair) subtracted when fitting to the scroller. */
const STAGE_PADDING = 36
const NO_ZOOM_TYPES = new Set(['video', 'audio', 'html'])
const NO_PRINT_TYPES = new Set(['video', 'audio'])

export function initialViewerState(opts: Partial<ViewerOptions> = {}): ViewerState {
  return {
    status: 'idle',
    error: null,
    page: 1,
    pageCount: 1,
    zoom: typeof opts.initialZoom === 'number' ? opts.initialZoom : 1,
    rotation: opts.initialRotation ?? 0,
    viewMode: opts.initialViewMode ?? 'paged',
    annotationTool: 'select',
    search: { ...IDLE_SEARCH },
    capabilities: { ...NO_CAPABILITIES },
  }
}

/** Nearest scrollable ancestor, or null. */
function findScrollParent(el: HTMLElement): HTMLElement | null {
  let p = el.parentElement
  while (p) {
    const oy = getComputedStyle(p).overflowY
    if (oy === 'auto' || oy === 'scroll') return p
    p = p.parentElement
  }
  return null
}

/** True when the user asked the system for less motion: scrolling then jumps instead of gliding. */
function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

const NOT_A_PAGE_REGION = new Set(['IMG', 'CANVAS', 'VIDEO', 'AUDIO', 'IFRAME', 'TABLE'])

function normalizeRotation(deg: number): Rotation {
  return ((((deg % 360) + 360) % 360) as Rotation)
}

/**
 * Framework-agnostic viewer: owns the document lifecycle plus page, zoom,
 * rotation, view-mode and search state, and drives the DOM the renderers
 * produce. The React `<DocViewer>` is a thin shell over this; Vue/Svelte/
 * vanilla apps can use it directly.
 */
export function createViewer(options: ViewerOptions): ViewerController {
  const { host } = options
  const pagination = options.pagination !== false
  const minZoom = options.minZoom ?? MIN_ZOOM
  const maxZoom = options.maxZoom ?? MAX_ZOOM
  const zoomStep = options.zoomStep ?? ZOOM_STEP
  const scrollEl = (): HTMLElement | null => options.scrollElement ?? findScrollParent(host)

  const store = createStore<ViewerState>(initialViewerState(options))
  // Zoomed pages must be free to outgrow the viewport (and scroll), so lift the
  // renderers' `max-width: var(--odv-page-max-width, 100%)` cap. Plain mode
  // keeps the default and fits the container.
  if (pagination) host.style.setProperty('--odv-page-max-width', 'none')
  let result: RenderResult | null = null
  let pages: HTMLElement[] = []
  let abort: AbortController | null = null
  let lastSource: DocSource | undefined
  let lastOverrides: LoadOverrides | undefined
  let observer: IntersectionObserver | undefined
  let destroyed = false
  /**
   * Zoom the renderer has natively rasterized at (via `result.setScale`).
   * CSS zoom covers the difference between the requested zoom and this, so
   * zooming feels instant and settles into a crisp re-raster.
   */
  let nativeZoom = 1
  const watermark = createWatermarkManager(options.watermark)
  let stopSelection: (() => void) | undefined
  /**
   * The annotation list while no document can hold it (before the first load, while one loads) and across a
   * reload of the same source; kept current from the renderer's change events. A different source starts over.
   */
  let annotationCache: Annotation[] = []
  /**
   * A list the host gave to `setAnnotations()` while no document could take it (one was still loading): handed to the
   * document once it has loaded, so it is not overwritten by what the renderer started with. Only that call sets it.
   */
  let pendingAnnotations: Annotation[] | undefined
  /** Take a list from the host into the cache; what is not valid (or not even a list) is skipped, with one warning. */
  const adoptAnnotations = (list: unknown): void => {
    const parsed = parseAnnotationsLoose(list)
    annotationCache = parsed.annotations
    const w = invalidWarning(parsed.skipped, parsed.reasons)
    if (w) options.onWarning?.(w)
  }
  adoptAnnotations(options.annotations)
  let searchRun = 0
  let detachGestures: (() => void) | undefined
  /**
   * Fit mode taken from `initialZoom` on each load. While set, the zoom is
   * re-fitted when the scroller's width changes or a rotation finishes; any
   * explicit zoom request clears it (and `fitWidth()` sets 'fit-width').
   */
  let fitMode: 'auto' | 'fit-width' | null = null
  let fitObserver: ResizeObserver | undefined
  let rescaleTimer: ReturnType<typeof setTimeout> | undefined
  let rescaleRun = 0
  const RESCALE_DEBOUNCE_MS = 150

  const state = () => store.get()
  /** An idle search that keeps the match-case / whole-word toggles. */
  const idleSearch = (): ViewerState['search'] => ({
    ...IDLE_SEARCH,
    caseSensitive: state().search.caseSensitive,
    wholeWord: state().search.wholeWord,
  })
  const clampZoom = (z: number) => Math.min(maxZoom, Math.max(minZoom, +z.toFixed(2)))

  // --- DOM application -----------------------------------------------------

  function applyVisibility(): void {
    if (!pagination) return
    const { viewMode, page } = state()
    pages.forEach((el, i) => {
      el.style.display = viewMode === 'paged' && i !== page - 1 ? 'none' : ''
    })
  }

  function applyZoom(): void {
    if (!pagination) return
    // `zoom` reflows content so the scroll container reports the scaled size
    // (and thus shows correct scrollbars), unlike `transform: scale`.
    host.style.setProperty('zoom', String(+(state().zoom / nativeZoom).toFixed(4)))
  }

  /** Base engine scale the renderer was created with (PDF: 1.5 by default). */
  function baseScale(): number {
    return (lastOverrides?.pdf ?? options.pdf)?.scale ?? 1.5
  }

  /** Ask the renderer to re-rasterize at base × zoom (debounced), then drop the CSS zoom. */
  function scheduleRescale(): void {
    if (!result?.setScale) return
    if (rescaleTimer) clearTimeout(rescaleTimer)
    rescaleTimer = setTimeout(async () => {
      rescaleTimer = undefined
      const target = state().zoom
      if (!result?.setScale || target === nativeZoom) return
      const forResult = result
      const started = ++rescaleRun
      // The page boxes change size as soon as the renderer starts: keep the watermark in step.
      watermark.setScale(target)
      try {
        await result.setScale(+(baseScale() * target).toFixed(2))
      } catch {
        // A newer raster (or another document) owns the watermark scale now.
        if (!destroyed && result === forResult && started === rescaleRun) watermark.setScale(nativeZoom)
        return
      }
      // Another document replaced this one, or a newer raster started (and will report its own zoom): nothing to record.
      if (destroyed || result !== forResult || started !== rescaleRun) return
      nativeZoom = target
      applyZoom()
      // The zoom moved on while this raster was in flight. Its own timer may already have fired and found nothing
      // to do (it compares against `nativeZoom`, which was still the old value), so ask again, or the pages would
      // stay at the in-between size.
      if (state().zoom !== nativeZoom) scheduleRescale()
    }, RESCALE_DEBOUNCE_MS)
  }

  function applyRotationFallback(): void {
    // Images get a CSS rotation; other formats without native support are
    // reported as not rotatable.
    if (result?.type !== 'image' || result.rotate) return
    const img = host.querySelector<HTMLElement>('img:not([data-odv-watermark])')
    if (!img) return
    const r = state().rotation
    img.style.transform = r ? `rotate(${r}deg)` : ''
    img.style.transformOrigin = 'center center'
  }

  function observePages(): void {
    observer?.disconnect()
    observer = undefined
    if (!pagination || state().viewMode !== 'continuous' || pages.length === 0) return
    const root = scrollEl()
    if (!root || typeof IntersectionObserver === 'undefined') return
    const ratios = new Map<Element, number>()
    observer = new IntersectionObserver(
      (entries) => {
        for (const e of entries) ratios.set(e.target, e.intersectionRatio)
        let best = -1
        let bestIdx = -1
        pages.forEach((el, i) => {
          const r = ratios.get(el) ?? 0
          if (r > best) {
            best = r
            bestIdx = i + 1
          }
        })
        if (best > 0 && bestIdx > 0 && bestIdx !== state().page) {
          store.set({ page: bestIdx })
          emitPageChange()
        }
      },
      { root, threshold: [0.1, 0.25, 0.5, 0.75, 1] },
    )
    pages.forEach((el) => observer!.observe(el))
  }

  /**
   * Give each page element a name a screen reader can read ("Page 3 of 12", "Slide 3 of 12") as a `group`, not a
   * landmark: a long document would otherwise have hundreds of landmarks. A name the renderer chose itself (an EPUB
   * section) is kept; the plain "Page N" some renderers set (with a `region` role) is made more specific.
   */
  function labelPages(messages: ReturnType<typeof resolveMessages>, type: string): void {
    const total = pages.length
    pages.forEach((el, i) => {
      if (NOT_A_PAGE_REGION.has(el.tagName)) return
      const existing = el.getAttribute('aria-label')
      if (existing && existing !== messages.pageLabel(i + 1)) return
      el.setAttribute('role', 'group')
      el.setAttribute('aria-label', type === 'pptx' ? messages.slideOfLabel(i + 1, total) : messages.pageOfLabel(i + 1, total))
    })
  }

  function emitPageChange(): void {
    const s = state()
    if (s.status === 'loaded') options.onPageChange?.(s.page, s.pageCount)
  }

  /**
   * Natural (zoom-independent) size of a page element. The element's own box
   * is authoritative: pages are not shrunk by CSS while paginating, and the
   * box is (native raster) × (CSS zoom) even mid-rescale. Content inside the
   * page (a picture in a DOCX page, a chart on a slide) says nothing about
   * the page, so intrinsic canvas/img sizes are only a fallback for when no
   * layout is available (rect is 0, e.g. happy-dom).
   */
  function naturalSize(el: HTMLElement): { width: number; height: number } {
    const rect = el.getBoundingClientRect()
    const z = state().zoom || 1
    if (rect.width > 0) return { width: rect.width / z, height: rect.height / z }
    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1
    const canvas = el.querySelector('canvas')
    // A natively re-rasterized canvas is nativeZoom× larger than at zoom 1.
    if (canvas && canvas.width) {
      return { width: canvas.width / dpr / nativeZoom, height: canvas.height / dpr / nativeZoom }
    }
    const img = el instanceof HTMLImageElement ? el : el.querySelector<HTMLImageElement>('img:not([data-odv-watermark])')
    if (img?.naturalWidth) return { width: img.naturalWidth, height: img.naturalHeight }
    return { width: 0, height: 0 }
  }

  // --- Loading -------------------------------------------------------------

  function teardownResult(): void {
    observer?.disconnect()
    observer = undefined
    fitObserver?.disconnect()
    fitObserver = undefined
    searchRun++
    if (rescaleTimer) clearTimeout(rescaleTimer)
    rescaleTimer = undefined
    rescaleRun++
    nativeZoom = 1
    watermark.detach()
    watermark.setScale(1)
    result?.destroy()
    result = null
    pages = []
  }

  async function load(source: DocSource, overrides?: LoadOverrides): Promise<RenderResult> {
    if (destroyed) throw new Error('Viewer has been destroyed.')
    // Re-assert: a previous controller on the same host may have been
    // destroyed after this one was created (it removes the property).
    if (pagination) host.style.setProperty('--odv-page-max-width', 'none')
    abort?.abort()
    const controller = new AbortController()
    abort = controller
    if (lastSource !== undefined && lastSource !== source) {
      annotationCache = []
      pendingAnnotations = undefined
    }
    // The list for this document, when the caller has one (it replaces whatever was kept).
    if (overrides?.annotations !== undefined) {
      adoptAnnotations(overrides.annotations)
      pendingAnnotations = undefined
    }
    lastSource = source
    lastOverrides = overrides
    teardownResult()
    // 'auto' / 'fit-width' compute the zoom afresh for every document, so a
    // zoom carried over from the previous one (automatic or manual) is dropped.
    const mode = options.initialZoom
    fitMode = mode === 'auto' || mode === 'fit-width' ? mode : null
    store.set({
      ...(fitMode ? { zoom: 1 } : {}),
      status: 'loading',
      error: null,
      annotationTool: 'select',
      page: 1,
      pageCount: 1,
      progress: undefined,
      search: idleSearch(),
      capabilities: { ...NO_CAPABILITIES },
      type: overrides?.type ?? options.type,
      meta: undefined,
      filename: undefined,
    })
    if (fitMode) applyZoom()

    try {
      const r = await renderDocument({
        container: host,
        source,
        type: overrides?.type ?? options.type,
        signal: controller.signal,
        pdf: overrides?.pdf ?? options.pdf,
        pptx: overrides?.pptx ?? options.pptx,
        docx: overrides?.docx ?? options.docx,
        csv: overrides?.csv ?? options.csv,
        xlsx: overrides?.xlsx ?? options.xlsx,
        tiff: overrides?.tiff ?? options.tiff,
        html: overrides?.html ?? options.html,
        code: overrides?.code ?? options.code,
        limits: overrides?.limits ?? options.limits,
        renderers: overrides?.renderers ?? options.renderers,
        fallback: overrides?.fallback ?? options.fallback,
        fetchOptions: overrides?.fetchOptions ?? options.fetchOptions,
        onProgress: (loaded, total) => {
          if (controller.signal.aborted) return
          store.set({ progress: { loaded, total } })
          options.onProgress?.(loaded, total)
        },
        onWarning: options.onWarning,
        onNavigate: (page) => goToPage(page),
        annotate: overrides?.annotate ?? options.annotate,
        annotations: annotationCache,
        onAnnotationsChange: (list, change) => {
          if (controller.signal.aborted || destroyed) return
          annotationCache = list.map(cloneAnnotation) // a copy: the host owns `list`
          options.onAnnotationsChange?.(list, change)
        },
        onAnnotationToolChange: (tool) => {
          if (!controller.signal.aborted && !destroyed) store.set({ annotationTool: tool })
        },
        theme: overrides?.theme ?? options.theme,
        onFormChange: (values) => {
          if (!controller.signal.aborted && !destroyed) options.onFormChange?.(values)
        },
        styleNonce: options.styleNonce,
        alt: overrides?.alt ?? options.alt,
        messages: resolveMessages(options.messages, overrides?.messages),
      })
      if (controller.signal.aborted || destroyed) {
        r.destroy()
        throw new DOMException('Aborted', 'AbortError')
      }
      result = r
      pages = r.pages ?? []
      // A list the host set while this document was loading wins over the one the renderer started with.
      if (pendingAnnotations && r.setAnnotations) r.setAnnotations(pendingAnnotations)
      pendingAnnotations = undefined
      if (r.getAnnotations) annotationCache = r.getAnnotations() // what the renderer kept after validating the list
      watermark.attach(pages, host)
      labelPages(resolveMessages(options.messages, overrides?.messages), r.type)
      store.set({
        status: 'loaded',
        type: r.meta.type,
        meta: r.meta,
        filename: r.filename,
        page: 1,
        pageCount: Math.max(pages.length || r.meta.pageCount || 1, 1),
        capabilities: {
          paged: pages.length > 1 || (r.meta.pageCount ?? 0) > 1,
          zoom: !NO_ZOOM_TYPES.has(r.type),
          print: !NO_PRINT_TYPES.has(r.type),
          rotate: typeof r.rotate === 'function' || r.type === 'image',
          search: !!r.search,
          thumbnails: !!r.thumbnails || pages.length > 1,
          outline: !!r.outline,
          rescale: typeof r.setScale === 'function',
          forms: typeof r.getFormFields === 'function',
          annotate: typeof r.getAnnotations === 'function',
        },
      })
      applyVisibility()
      refit()
      applyZoom()
      if (state().zoom !== 1) scheduleRescale()
      if (state().rotation !== 0) void applyRotation()
      observePages()
      observeFit()
      attachGestures()
      options.onLoad?.(r.meta)
      emitPageChange()
      return r
    } catch (err) {
      if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
        throw err
      }
      const e = err instanceof Error ? err : new Error(String(err))
      store.set({ status: 'error', error: e })
      options.onError?.(e)
      throw e
    }
  }

  // --- Navigation ----------------------------------------------------------

  function goToPage(n: number): void {
    navigate(n, true)
  }

  /** `refreshSearch` is off for search-driven jumps (the match is already on that page). */
  function navigate(n: number, refreshSearch: boolean): void {
    const total = state().pageCount
    const clamped = Math.min(Math.max(1, Math.round(n)), total)
    const changed = clamped !== state().page
    store.set({ page: clamped })
    result?.goToPage?.(clamped)
    applyVisibility()
    const scroller = scrollEl()
    if (state().viewMode === 'continuous' && scroller) {
      const el = pages[clamped - 1]
      if (el) {
        // Scroll by the delta between the page top and the viewport top;
        // `scrollIntoView` is unreliable inside nested flex/zoom layouts.
        const delta = el.getBoundingClientRect().top - scroller.getBoundingClientRect().top
        scroller.scrollTo?.({ top: scroller.scrollTop + delta, behavior: prefersReducedMotion() ? 'auto' : 'smooth' })
      }
    } else {
      scroller?.scrollTo?.({ top: 0, left: 0 })
    }
    if (changed) emitPageChange()
    // A provider that covers only the shown page has to look again on the new one.
    const query = state().search.query
    if (changed && refreshSearch && result?.search?.scope === 'page' && query) void search(query)
  }

  // --- Outline -------------------------------------------------------------

  async function getOutline(): Promise<OutlineItem[]> {
    const provider = result?.outline
    if (!provider) return []
    const run = result
    const items = await provider.items()
    return run === result ? items : []
  }

  async function goToOutlineItem(item: OutlineItem): Promise<void> {
    const provider = result?.outline
    if (!provider) return
    // Only web links; pdf.js already filters, this guards other providers.
    if (item.url && item.page === undefined) {
      if (/^(https?:|mailto:|tel:|ftp:)/i.test(item.url)) window.open(item.url, '_blank', 'noopener,noreferrer')
      return
    }
    if (item.page === undefined) return
    const run = result
    let target: { page: number; element?: Element }
    try {
      target = await provider.goTo(item)
    } catch {
      return
    }
    if (run !== result || destroyed) return
    navigate(target.page, true)
    try {
      target.element?.scrollIntoView({ block: 'start', inline: 'nearest' })
    } catch {
      /* ignore */
    }
  }

  // --- Zoom ----------------------------------------------------------------

  /** Re-apply the active fit mode (no-op when none, or when nothing can be measured). */
  function refit(): void {
    if (!fitMode) return
    const scroller = scrollEl()
    const el = pages[state().page - 1]
    if (!scroller || !el) return
    const avail = scroller.clientWidth - STAGE_PADDING
    const { width } = naturalSize(el)
    if (!(width > 0 && avail > 0)) return
    // 'auto' never enlarges: pages are no longer shrunk by CSS, so only
    // shrink when the page is wider than the room available.
    const z = fitMode === 'auto' ? Math.min(1, avail / width) : avail / width
    applyZoomValue(z)
  }

  /** Keep a fitted zoom fitted as the viewer's own width changes. */
  function observeFit(): void {
    fitObserver?.disconnect()
    fitObserver = undefined
    const scroller = scrollEl()
    if (!fitMode || !pagination || !scroller || typeof ResizeObserver === 'undefined') return
    // Compare offsetWidth: clientWidth flips when a scrollbar appears, which
    // refitting itself can cause (oscillation).
    let last = scroller.offsetWidth
    fitObserver = new ResizeObserver(() => {
      const w = scroller.offsetWidth
      if (w === last) return
      last = w
      refit()
    })
    fitObserver.observe(scroller)
  }

  /** A zoom the user asked for (button, key, gesture, `setZoom()`), as opposed to a re-fit after a resize. */
  function userZoom(change: () => void): void {
    const before = state().zoom
    change()
    if (state().zoom !== before) options.onUserZoom?.(state().zoom)
  }

  function setZoom(z: number): void {
    userZoom(() => {
      fitMode = null
      applyZoomValue(z)
    })
  }

  function applyZoomValue(z: number): void {
    if (state().status === 'loaded' && !state().capabilities.zoom) return
    const zoom = clampZoom(z)
    if (zoom === state().zoom) return
    store.set({ zoom })
    applyZoom()
    scheduleRescale()
  }

  function fitWidth(): void {
    userZoom(() => {
      fitMode = 'fit-width'
      refit()
    })
    observeFit()
  }

  function fitPage(): void {
    const scroller = scrollEl()
    const el = pages[state().page - 1]
    if (!scroller || !el) return
    const availW = scroller.clientWidth - STAGE_PADDING
    const availH = scroller.clientHeight - STAGE_PADDING
    const { width, height } = naturalSize(el)
    if (width > 0 && height > 0 && availW > 0 && availH > 0) {
      setZoom(Math.min(availW / width, availH / height))
    }
  }

  // --- Gestures ------------------------------------------------------------

  function attachGestures(): void {
    if (!options.gestures || detachGestures || !pagination) return
    const el = scrollEl()
    if (!el) return
    // Let the browser pan/scroll with one finger; we handle pinch ourselves.
    el.style.touchAction = 'pan-x pan-y'

    const onWheel = (e: WheelEvent): void => {
      if (!(e.ctrlKey || e.metaKey)) return // plain wheel = scroll
      e.preventDefault()
      // Trackpad pinch arrives as ctrl+wheel with small deltas; wheel+ctrl as ±100.
      const factor = Math.exp(-e.deltaY * (Math.abs(e.deltaY) < 50 ? 0.01 : 0.002))
      setZoom(state().zoom * factor)
    }

    const pointers = new Map<number, { x: number; y: number }>()
    let pinchStart: { distance: number; zoom: number } | undefined
    let swipeStart: { x: number; y: number; id: number } | undefined
    const distance = (): number => {
      const [a, b] = [...pointers.values()]
      return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0
    }
    const onPointerDown = (e: PointerEvent): void => {
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
      if (pointers.size === 2) {
        pinchStart = { distance: distance(), zoom: state().zoom }
        swipeStart = undefined
      } else if (pointers.size === 1 && e.pointerType !== 'mouse' && !isTypingEvent(e)) {
        // (not in a form field: a drag there selects its text)
        swipeStart = { x: e.clientX, y: e.clientY, id: e.pointerId }
      }
    }
    const onPointerMove = (e: PointerEvent): void => {
      if (!pointers.has(e.pointerId)) return
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
      if (pinchStart && pointers.size === 2) {
        const d = distance()
        if (pinchStart.distance > 0 && d > 0) {
          e.preventDefault()
          setZoom(pinchStart.zoom * (d / pinchStart.distance))
        }
      }
    }
    const onPointerEnd = (e: PointerEvent): void => {
      const start = swipeStart
      pointers.delete(e.pointerId)
      if (pointers.size < 2) pinchStart = undefined
      if (start && start.id === e.pointerId && e.type === 'pointerup') {
        const dx = e.clientX - start.x
        const dy = e.clientY - start.y
        // A clear horizontal flick in paged mode flips the page.
        if (state().viewMode === 'paged' && Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 2) {
          if (dx < 0) goToPage(state().page + 1)
          else goToPage(state().page - 1)
        }
      }
      if (pointers.size === 0) swipeStart = undefined
    }

    el.addEventListener('wheel', onWheel, { passive: false })
    el.addEventListener('pointerdown', onPointerDown)
    el.addEventListener('pointermove', onPointerMove)
    el.addEventListener('pointerup', onPointerEnd)
    el.addEventListener('pointercancel', onPointerEnd)
    detachGestures = () => {
      el.removeEventListener('wheel', onWheel)
      el.removeEventListener('pointerdown', onPointerDown)
      el.removeEventListener('pointermove', onPointerMove)
      el.removeEventListener('pointerup', onPointerEnd)
      el.removeEventListener('pointercancel', onPointerEnd)
      el.style.touchAction = ''
      detachGestures = undefined
    }
  }

  // --- Rotation ------------------------------------------------------------

  async function applyRotation(): Promise<void> {
    const rotation = state().rotation
    if (result?.rotate) await result.rotate(rotation)
    else applyRotationFallback()
    // The page box changed (landscape/portrait): keep a fitted zoom fitted.
    if (rotation === state().rotation) refit()
  }

  function setRotation(rotation: Rotation): void {
    if (!state().capabilities.rotate) return
    const r = normalizeRotation(rotation)
    store.set({ rotation: r })
    void applyRotation()
  }

  // --- Search --------------------------------------------------------------

  function scrollToTarget(target: Element | Range | undefined): void {
    if (!target) return
    const el =
      target instanceof Element
        ? target
        : (target.startContainer instanceof Element
            ? target.startContainer
            : target.startContainer.parentElement)
    try {
      el?.scrollIntoView({ block: 'center', inline: 'nearest' })
    } catch {
      /* ignore */
    }
  }

  async function selectMatch(i: number): Promise<void> {
    const provider = result?.search
    if (!provider) return
    const run = searchRun
    const { page, element } = await provider.select(i)
    if (run !== searchRun) return
    store.set({ search: { ...state().search, current: i + 1 } })
    if (page !== state().page) navigate(page, false)
    scrollToTarget(element)
  }

  async function search(query: string, options?: Pick<SearchOptions, 'caseSensitive' | 'wholeWord'>): Promise<number> {
    const provider = result?.search
    const run = ++searchRun
    const caseSensitive = options?.caseSensitive ?? state().search.caseSensitive
    const wholeWord = options?.wholeWord ?? state().search.wholeWord
    if (!provider) {
      store.set({ search: { query, status: 'done', total: 0, current: 0, caseSensitive, wholeWord } })
      return 0
    }
    store.set({ search: { query, status: 'searching', total: 0, current: 0, caseSensitive, wholeWord } })
    const r = await provider.search(query, { caseSensitive, wholeWord })
    if (run !== searchRun) return r.total
    store.set({ search: { query, status: 'done', total: r.total, current: r.total ? 1 : 0, caseSensitive, wholeWord } })
    if (r.total) await selectMatch(0)
    return r.total
  }

  async function step(delta: 1 | -1): Promise<void> {
    const { total, current } = state().search
    if (!total) return
    const next = (((current - 1 + delta) % total) + total) % total
    await selectMatch(next)
  }

  // --- View mode -----------------------------------------------------------

  function setViewMode(mode: ViewMode): void {
    if (mode === state().viewMode) return
    store.set({ viewMode: mode })
    applyVisibility()
    observePages()
  }

  // --- Text & selection ----------------------------------------------------

  /** DOM-based text for formats whose renderer has no `getText` (no layout needed, so hidden pages work). */
  function domFallbackText(page: number | undefined): string {
    const els = pages.length ? pages : [host]
    if (page === undefined) return joinPages(els.map((el) => domText(el)))
    const el = Number.isInteger(page) ? els[page - 1] : undefined
    return el ? domText(el) : ''
  }

  async function getText(opts: { page?: number; signal?: AbortSignal } = {}): Promise<string> {
    const { page, signal } = opts
    const aborted = () => new DOMException('Aborted', 'AbortError')
    if (signal?.aborted) throw aborted()
    const r = result
    if (!r) return ''
    const text = r.getText ? await r.getText(page, signal) : domFallbackText(page)
    if (signal?.aborted) throw aborted()
    return text
  }

  const selectionContext: SelectionContext = {
    host,
    pages: () => pages,
    currentPage: () => state().page,
    rotation: () => (result?.rotate ? state().rotation : 0),
  }
  if (options.onSelectionChange && typeof document !== 'undefined') {
    stopSelection = trackSelection(selectionContext, (s) => {
      if (!destroyed) options.onSelectionChange?.(s)
    })
  }

  const controller: ViewerController = {
    host,
    getState: state,
    subscribe: store.subscribe,

    load,
    reload() {
      if (lastSource === undefined) return Promise.reject(new Error('Nothing to reload.'))
      return load(lastSource, lastOverrides)
    },
    getResult: () => result,
    getMessages: () => resolveMessages(options.messages, lastOverrides?.messages),

    goToPage,
    nextPage: () => goToPage(state().page + 1),
    prevPage: () => goToPage(state().page - 1),
    getPage: () => state().page,
    getPageCount: () => state().pageCount,

    setZoom,
    zoomIn: () => setZoom(state().zoom + zoomStep),
    zoomOut: () => setZoom(state().zoom - zoomStep),
    resetZoom: () => setZoom(1),
    fitWidth,
    fitPage,

    rotate: (delta = 90) => setRotation(normalizeRotation(state().rotation + delta)),
    setRotation,

    setViewMode,
    toggleViewMode: () => setViewMode(state().viewMode === 'paged' ? 'continuous' : 'paged'),

    search,
    findNext: () => step(1),
    findPrev: () => step(-1),
    clearSearch() {
      searchRun++
      result?.search?.clear()
      store.set({ search: idleSearch() })
    },

    getOutline,
    goToOutlineItem,

    print() {
      const printing = result
      const run = (bytes?: Uint8Array): void =>
        printDocument({
          bytes: bytes ?? result?.bytes,
          source: lastSource,
          filename: result?.filename,
          type: state().type,
          host,
          pages,
          printHtml: result?.getPrintHtml?.(),
          watermark: watermark.resolved(),
          // Highlights live in the overlay, not in the file: print page images with them painted in.
          annotated: !!result?.getAnnotations?.().some((a) => a.type === 'highlight'),
          renderPageImage: result?.renderPageImage && ((n, o) => result!.renderPageImage!(n, o)),
          pageCount: state().pageCount,
          baseScale: baseScale(),
          signal: abort?.signal,
          onWarning: options.onWarning,
        })
      // A PDF form the reader filled in is printed from the filled PDF. (With a watermark the pages are printed as
      // images, which already show the entered values, so the bytes are not needed.)
      const filled = printing?.hasFormChanges?.() && printing.getFilledBytes && !watermark.resolved()
      // Most renderers know their print markup at once; one with data still on its way (a big sheet) says when it is complete.
      const ready = printing?.preparePrint ? printing.preparePrint() : Promise.resolve()
      if (filled || printing?.preparePrint) {
        void Promise.all([ready, filled ? printing!.getFilledBytes!() : undefined]).then(
          ([, bytes]) => {
            if (result === printing && !destroyed) run(bytes)
          },
          (err) => {
            if (!filled || result !== printing) return
            options.onWarning?.({
              code: 'pdf/forms-save-failed',
              format: 'pdf',
              message: `Could not save the filled form for printing: ${err instanceof Error ? err.message : String(err)}`,
            })
          },
        )
      } else if (printing && !printing.bytes && printing.getBytes && state().type === 'pdf' && !watermark.resolved()) {
        // A PDF read in pieces: the print frame needs the whole file as a same-origin Blob, so fetch what is missing.
        void printing.getBytes().then(
          (bytes) => {
            if (result === printing) run(bytes)
          },
          (err: unknown) =>
            options.onWarning?.({
              code: 'print/fetch-failed',
              format: 'pdf',
              message: `The PDF could not be fetched in full, so it was not printed: ${err instanceof Error ? err.message : String(err)}`,
            }),
        )
      } else run()
    },
    download(filename) {
      const saving = result
      const input = {
        bytes: saving?.bytes,
        source: lastSource,
        filename: filename ?? saving?.filename,
        type: state().type,
      }
      if (saving?.hasFormChanges?.() && saving.getFilledBytes) {
        // Never fall back to the unfilled file: the reader would lose what they typed without knowing.
        void saving.getFilledBytes().then(
          (bytes) => {
            if (result === saving && !destroyed) downloadDocument({ ...input, bytes })
          },
          (err) => {
            if (result !== saving) return
            options.onWarning?.({
              code: 'pdf/forms-save-failed',
              format: 'pdf',
              message: `Could not save the filled form: ${err instanceof Error ? err.message : String(err)}`,
            })
          },
        )
        return
      }
      if (saving && !saving.bytes && saving.getBytes && !canLinkToSource(lastSource, lastOverrides?.fetchOptions ?? options.fetchOptions)) {
        // A document read in pieces, behind a cross-origin or authenticated URL: a link would not work, so fetch the
        // rest and offer it as a Blob.
        void saving.getBytes().then(
          (bytes) => {
            if (result === saving) downloadDocument({ ...input, bytes })
          },
          (err: unknown) =>
            options.onWarning?.({
              code: 'download/fetch-failed',
              format: saving.type,
              message: `The document could not be fetched in full, so it was not downloaded: ${err instanceof Error ? err.message : String(err)}`,
            }),
        )
        return
      }
      downloadDocument(input)
    },

    async getFormFields() {
      return (await result?.getFormFields?.()) ?? []
    },
    async getFormValues() {
      return (await result?.getFormValues?.()) ?? {}
    },
    async setFormValues(values) {
      await result?.setFormValues?.(values)
    },
    async getFilledBytes() {
      const r = result
      if (!r) throw new Error('No document is loaded.')
      if (r.getFilledBytes) return r.getFilledBytes()
      if (r.bytes) return r.bytes.slice()
      // A PDF read in pieces keeps no copy in memory: fetch the whole file.
      if (r.getBytes) return (await r.getBytes()).slice()
      throw new Error('This document has no bytes to save.')
    },

    getText,
    getSelection: () => readSelection(selectionContext),
    setWatermark: (w) => watermark.set(w),

    getAnnotations: () => (result?.getAnnotations ? result.getAnnotations() : annotationCache.map(cloneAnnotation)),
    setAnnotations(list) {
      if (result?.setAnnotations) {
        const outcome = result.setAnnotations(list)
        annotationCache = result.getAnnotations?.() ?? annotationCache
        return outcome
      }
      const parsed = parseAnnotationList(list)
      annotationCache = parsed.annotations
      pendingAnnotations = parsed.annotations
      const w = invalidWarning(parsed.skipped, parsed.reasons)
      if (w) options.onWarning?.(w)
      return { loaded: parsed.annotations.length, skipped: parsed.skipped }
    },
    addAnnotation: (a) => result?.addAnnotation?.(a) ?? null,
    updateAnnotation: (id, patch) => result?.updateAnnotation?.(id, patch) ?? null,
    removeAnnotation: (id) => result?.removeAnnotation?.(id) ?? false,
    setAnnotationTool(tool: AnnotationTool) {
      result?.setAnnotationTool?.(tool)
    },

    handleKeyDown(e) {
      if (options.keyboardShortcuts === false) return false
      // An IME composition owns its keys; and a key typed into a field is text, not a shortcut (the caller may
      // hand us every key press that bubbles up from inside the viewer, fields included).
      if (isComposingEvent(e)) return false
      const typing = isTypingEvent(e)
      if (e.ctrlKey || e.metaKey) {
        // Ctrl/Cmd + / = zoom in, - out, 0 reset; everything else is the browser's.
        if (e.altKey || !state().capabilities.zoom) return false
        if (e.key === '+' || e.key === '=') controller.zoomIn()
        else if (e.key === '-') controller.zoomOut()
        else if (e.key === '0') controller.resetZoom()
        else return false
        e.preventDefault()
        return true
      }
      // Alt+←/→ is browser history; never steal it.
      // Arrow, Page and Home/End keys inside a form field (or any text widget) are for editing it.
      if (e.altKey || typing) return false
      const total = state().pageCount
      const canZoom = state().capabilities.zoom
      let handled = true
      if (e.key === 'ArrowRight' || e.key === 'PageDown') goToPage(state().page + 1)
      else if (e.key === 'ArrowLeft' || e.key === 'PageUp') goToPage(state().page - 1)
      else if (e.key === 'Home') goToPage(1)
      else if (e.key === 'End') goToPage(total)
      else if (e.key === 'n' && !e.shiftKey && total > 1) goToPage(state().page + 1)
      else if (e.key === 'p' && !e.shiftKey && total > 1) goToPage(state().page - 1)
      else if ((e.key === '+' || e.key === '=') && canZoom) controller.zoomIn()
      else if (e.key === '-' && !e.shiftKey && canZoom) controller.zoomOut()
      else if (e.key === '0' && !e.shiftKey && canZoom) controller.resetZoom()
      else handled = false
      if (handled) e.preventDefault()
      return handled
    },

    destroy() {
      if (destroyed) return
      destroyed = true
      abort?.abort()
      abort = null
      detachGestures?.()
      stopSelection?.()
      stopSelection = undefined
      teardownResult()
      watermark.destroy()
      host.style.removeProperty('zoom')
      host.style.removeProperty('--odv-page-max-width')
      store.set(initialViewerState(options))
    },
  }
  return controller
}
