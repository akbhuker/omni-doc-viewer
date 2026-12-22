import { RenderError, type PdfFormValue, type PdfPasswordReason, type Renderer } from '../../types'
import { resolveMessages } from '../../messages'
import { confine } from '../../contain'
import { resolveRangeLoading } from '../../range'
import { paintHighlights } from '../../annotate/canvas'
import { createAnnotationManager } from '../../annotate/manager'
import { joinPages, pdfItemsText } from '../../text-extract'
import { injectPdfLayerStyles } from './css'
import { createFormSession, nameFormInputs, type FormSession } from './form-session'
import { createLinkService } from './links'
import { createPdfOutlineProvider } from './outline'
import { createPdfSearchProvider } from './search'
import { createPdfThumbnailProvider } from './thumbnails'
import { createRangeTransport } from './range'
import { assetUrlsFrom, configureWorker, workerBaseOf, cdnBaseFor } from './worker'

export { setPdfWorkerSrc } from './worker'

type Rotation = 0 | 90 | 180 | 270

/**
 * The clockwise turn from the page annotations are stored on (pdf.js's frame at `rotation: 0`, which ignores the
 * page's own `/Rotate`) to the page as drawn: the page's own `/Rotate` plus the user's rotation, the same turn
 * as `effectiveRotation`. The one place annotations get their rotation from: the on-screen layers and the
 * printed page images both go through it.
 */
const annotationTurn = (ownRotate: number, userRotation: number): Rotation =>
  ((((Math.round(((Number(ownRotate) || 0) + userRotation) / 90) * 90) % 360) + 360) % 360) as Rotation

/** Marker for "the password callback gave up" so we can map it precisely. */
class PasswordCancelled extends Error {
  constructor() {
    super('Password entry cancelled')
    this.name = 'PasswordCancelled'
  }
}

async function loadPdfjs(legacy?: boolean): Promise<any> {
  return legacy ? import('pdfjs-dist/legacy/build/pdf.mjs') : import('pdfjs-dist')
}

export const render: Renderer = async ({ container, bytes, range, options, signal, warn }) => {
  const tuning = options.pdf ?? {}
  const messages = resolveMessages(options.messages)
  const pdfjs: any = await loadPdfjs(tuning.legacy)

  const worker = await configureWorker(pdfjs, {
    explicit: tuning.workerSrc,
    cdn: tuning.workerFallbackCdn,
    legacy: tuning.legacy,
  })
  if (worker.warning) warn(worker.warning)

  // Asset folders (CMaps for CJK, standard fonts, wasm decoders): explicit
  // `assetsUrl`, else next to a package-layout worker, else the CDN base.
  const assetBase =
    tuning.assetsUrl ??
    workerBaseOf(worker.src) ??
    (worker.strategy === 'cdn'
      ? cdnBaseFor(String(pdfjs.version ?? ''), tuning.workerFallbackCdn ?? true)
      : undefined)
  const assets = assetBase ? assetUrlsFrom(assetBase) : undefined

  let scale = tuning.scale ?? 1.5
  let rotation: Rotation = 0
  const password = tuning.password
  const wantText = tuning.textLayer !== false
  const wantLinks = tuning.annotations !== false
  const maxRendered = Math.max(1, tuning.maxRenderedPages ?? 12)

  // A big PDF behind a URL is read in pieces: `bytes` is then only its first part, and pdf.js asks for the rest
  // (the index at the end, then the pages that are looked at) through our range transport.
  let rangeFailure: ((err: Error) => void) | undefined
  const rangeFailed = new Promise<never>((_, reject) => {
    rangeFailure = reject
  })
  rangeFailed.catch(() => {}) // only read while the document is opening
  let rangeTransport: ReturnType<typeof createRangeTransport> | undefined
  let opened = false
  let closeOnRangeFailure: () => void = () => {}
  if (range) {
    rangeTransport = createRangeTransport(pdfjs, range, bytes, {
      signal,
      onError: (err) => {
        if (!opened) return rangeFailure?.(err)
        // The document is open but a page needs bytes that cannot be fetched: nothing else can ever be read,
        // so say so once and close it instead of leaving pages that wait forever.
        warn({
          code: 'pdf/range-failed',
          message: `The rest of the PDF could not be fetched, so no further pages can be shown: ${err.message}`,
          details: { cause: err },
        })
        closeOnRangeFailure()
      },
    })
  }

  const rangeConfig = range ? resolveRangeLoading(tuning) : undefined
  // pdf.js may transfer/detach the underlying buffer, so hand it a copy.
  const loadingTask = pdfjs.getDocument({
    ...(rangeTransport
      ? {
          range: rangeTransport.transport,
          rangeChunkSize: rangeConfig?.chunkSize,
          // We deliver ranges whole (never as a stream), and fetch only what is asked for unless told otherwise.
          disableStream: true,
          disableAutoFetch: rangeConfig?.autoFetch !== true,
        }
      : { data: bytes.slice() }),
    password: typeof password === 'string' ? password : undefined,
    cMapUrl: tuning.cMapUrl ?? assets?.cMapUrl,
    cMapPacked: true,
    standardFontDataUrl: tuning.standardFontDataUrl ?? assets?.standardFontDataUrl,
    wasmUrl: tuning.wasmUrl ?? assets?.wasmUrl,
    iccUrl: tuning.iccUrl ?? assets?.iccUrl,
    // Forms are filled in by hand: no PDF JavaScript runs (the sandbox is not loaded) and XFA forms are not drawn.
    enableScripting: false,
    enableXfa: false,
  })

  if (typeof password === 'function') {
    loadingTask.onPassword = (update: (value: string | Error) => void, reasonCode: number) => {
      const reason: PdfPasswordReason =
        reasonCode === pdfjs.PasswordResponses?.INCORRECT_PASSWORD ? 'incorrect' : 'need'
      Promise.resolve()
        .then(() => password(reason))
        .then(
          (value) => update(value == null ? new PasswordCancelled() : value),
          (err) => update(err instanceof Error ? err : new Error(String(err))),
        )
    }
  }

  closeOnRangeFailure = () => {
    void loadingTask.destroy?.()
  }

  let pdf: any
  try {
    if (rangeTransport) {
      // pdf.js is never told a range failed or the request was cancelled, so a load that is waiting on one must be
      // ended here (below, by destroying the task) instead of waiting forever.
      const aborted = new Promise<never>((_, reject) => {
        const abort = () => reject(new DOMException('Aborted', 'AbortError'))
        if (signal?.aborted) abort()
        else signal?.addEventListener('abort', abort, { once: true })
      })
      aborted.catch(() => {})
      pdf = await Promise.race([loadingTask.promise, rangeFailed, aborted])
    } else {
      pdf = await loadingTask.promise
    }
  } catch (err) {
    if (rangeTransport) {
      rangeTransport.abort()
      void loadingTask.destroy?.()
      loadingTask.promise.catch(() => {})
    }
    throw mapLoadError(err)
  }
  opened = true
  if (signal?.aborted) {
    void loadingTask.destroy?.()
    throw new DOMException('Aborted', 'AbortError')
  }

  // Fillable fields: only a PDF that really has fields the reader can fill in takes the forms path (a file whose
  // only fields are signatures or push buttons does not). Any other document is drawn exactly as before (links
  // only, the page canvas shows every annotation). The lookup runs alongside the page setup below and is awaited
  // just before the first page is drawn, so it does not delay the first paint.
  const FILLABLE = new Set(['text', 'checkbox', 'radiobutton', 'combobox', 'listbox'])
  const fieldObjectsRead: Promise<Map<string, any[]> | null> =
    tuning.forms !== false && typeof pdfjs.AnnotationLayer === 'function'
      ? Promise.resolve()
          .then(() => pdf.getFieldObjects())
          .then(
            (found: unknown) => {
              if (!(found instanceof Map)) return null
              for (const list of found.values()) if (list.some((f: any) => FILLABLE.has(f?.type))) return found as Map<string, any[]>
              return null
            },
            () => null, // A form that cannot be read stays a static page.
          )
      : Promise.resolve(null)
  let fieldObjects: Map<string, any[]> | null = null
  let formsOn = false
  /** Warn once when a page's form layer could not be built (that page is then drawn without inputs). */
  let formsLayerWarned = false
  /** pdf.js `AnnotationMode` values (read only when there is a form, so a build without the export is unaffected). */
  const annotationMode = (name: 'ENABLE_FORMS' | 'ENABLE_STORAGE'): number =>
    pdfjs.AnnotationMode?.[name] ?? (name === 'ENABLE_FORMS' ? 2 : 3)
  let forms: FormSession | undefined

  // The outline is cheap (one worker round-trip); fetch it alongside page setup.
  const outlineNodes: Promise<any[] | null> = Promise.resolve()
    .then(() => pdf.getOutline?.())
    .then(
    (nodes) => (Array.isArray(nodes) && nodes.length > 0 ? nodes : null),
    () => null,
  )

  const wrapper = document.createElement('div')
  wrapper.className = 'odv-pdf'
  wrapper.style.display = 'flex'
  wrapper.style.flexDirection = 'column'
  wrapper.style.alignItems = 'center'
  // `safe` keeps the left edge of a page wider than the stage reachable by scrolling
  // (plain `center` pushes the overflow off the unscrollable left side).
  wrapper.style.alignItems = 'safe center'
  wrapper.style.gap = '12px'
  container.appendChild(wrapper)

  const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1
  injectPdfLayerStyles()

  // Per-page bookkeeping. Pages are virtualized: we reserve their size up front
  // (so the scrollbar and page navigation are correct immediately) but only
  // rasterize a page — and build its layers — when it nears the viewport,
  // freeing it again once it scrolls far away (plus an LRU cap). This keeps a
  // 500-page PDF fast and memory-bounded instead of rendering every page.
  interface PageState {
    el: HTMLElement
    /** Page size in PDF points in the page's own orientation (its `/Rotate` applied), before the user's rotation. */
    pointWidth: number
    pointHeight: number
    /** The page's own `/Rotate` (already part of `pointWidth` / `pointHeight`). */
    ownRotate: number
    userUnit: number
    sized: boolean
    rendered: boolean
    rendering: boolean
    /** Bumped on every (re)render request so stale renders are dropped. */
    generation: number
    resize?: ResizeObserver
    /** The pdf.js TextLayer instance while rendered (search highlights use its spans). */
    textLayer?: any
  }
  const states: PageState[] = []
  const pages: HTMLElement[] = []
  const visible = new Set<number>()
  const renderedOrder: number[] = []
  const renderedListeners = new Set<(page: number) => void>()
  let destroyed = false

  /** Box width in points for the current rotation. */
  const boxPointWidth = (st: PageState) => (rotation % 180 ? st.pointHeight : st.pointWidth)
  const boxPointHeight = (st: PageState) => (rotation % 180 ? st.pointWidth : st.pointHeight)

  /** Apply size (from point dims × scale × rotation) to a page box. */
  function relayout(st: PageState): void {
    const w = boxPointWidth(st) * scale
    const h = boxPointHeight(st) * scale
    st.el.style.width = `${Math.floor(w)}px`
    if (!st.rendered) st.el.style.aspectRatio = `${w} / ${h}`
    if (st.userUnit !== 1) st.el.style.setProperty('--user-unit', String(st.userUnit))
    syncScaleFactor(st)
  }

  /** pdf.js sizes its layers from `--scale-factor` = rendered px per PDF point. */
  function syncScaleFactor(st: PageState): void {
    const cssWidth = st.el.clientWidth || boxPointWidth(st) * scale
    st.el.style.setProperty('--scale-factor', String(cssWidth / boxPointWidth(st)))
  }

  /**
   * The rotation a page is drawn at: its own `/Rotate` plus the user's. pdf.js treats an explicit
   * `rotation` as a replacement for the page's own, so the two are added here.
   */
  const effectiveRotation = (page: any): number => annotationTurn(page.rotate, rotation)

  function setPointSize(st: PageState, page: any): void {
    const vp = page.getViewport({ scale: 1 })
    st.pointWidth = vp.width
    st.pointHeight = vp.height
    st.ownRotate = Number(page.rotate) || 0
    st.userUnit = Number(page.userUnit) || 1
    st.sized = true
  }

  // Pass 1 — read ONE page to size every box immediately (first paint after a
  // single worker round-trip); real sizes for the rest arrive in the background.
  const firstPage = await pdf.getPage(1)
  const first = { w: 0, h: 0, unit: 1, rotate: 0 }
  {
    const vp = firstPage.getViewport({ scale: 1 })
    first.w = vp.width
    first.h = vp.height
    first.unit = Number(firstPage.userUnit) || 1
    first.rotate = Number(firstPage.rotate) || 0
  }
  firstPage.cleanup()

  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
    const pageEl = document.createElement('div')
    pageEl.className = 'odv-pdf-page'
    pageEl.style.position = 'relative'
    // A link annotation's rectangle comes from the file and may lie far outside its page: it must not cover (or take
    // the clicks of) the page around the viewer. `contain: paint` clips it, and its hit area, to the page.
    confine(pageEl)
    // Fit the container by default; <DocViewer>/createViewer set `--odv-page-max-width: none`
    // while paginating so zoomed pages can outgrow the viewport and scroll.
    pageEl.style.maxWidth = 'var(--odv-page-max-width, 100%)'
    pageEl.style.background = 'var(--odv-page-bg, #fff)'
    pageEl.style.boxShadow = 'var(--odv-page-shadow, 0 1px 4px rgba(0,0,0,0.18))'
    pageEl.setAttribute('role', 'region')
    pageEl.setAttribute('aria-label', messages.pageLabel(pageNum))
    pageEl.dataset.odvPage = String(pageNum)
    const st: PageState = {
      el: pageEl,
      pointWidth: first.w,
      pointHeight: first.h,
      ownRotate: first.rotate,
      userUnit: first.unit,
      sized: pageNum === 1,
      rendered: false,
      rendering: false,
      generation: 0,
    }
    relayout(st)
    wrapper.appendChild(pageEl)
    pages.push(pageEl)
    states.push(st)
  }

  // Highlights and notes (opt-in): a layer per rendered page, built by `createLayer` below. Kept in `annotate/`.
  const annot = options.annotate?.enabled
    ? createAnnotationManager({
        host: container,
        pages: () => pages,
        pageCount: pdf.numPages,
        // Annotations are stored on the page before its own /Rotate: undo it on the size and add it to the turn.
        pageSize: (n) => {
          const st = states[n - 1]
          if (!st) return undefined
          return st.ownRotate % 180 ? { width: st.pointHeight, height: st.pointWidth } : { width: st.pointWidth, height: st.pointHeight }
        },
        rotation: (n) => annotationTurn(states[n - 1]?.ownRotate ?? first.rotate, rotation),
        options: options.annotate,
        messages,
        initial: options.annotations,
        onChange: options.onAnnotationsChange,
        onWarning: warn,
        onToolChange: options.onAnnotationToolChange,
      })
    : undefined

  // Pass 2 (background) — correct sizes for pages that differ from page 1.
  async function sizePages(): Promise<void> {
    const BATCH = 8
    for (let start = 2; start <= pdf.numPages; start += BATCH) {
      if (signal?.aborted || destroyed) return
      const nums: number[] = []
      for (let n = start; n < start + BATCH && n <= pdf.numPages; n++) nums.push(n)
      let loaded: any[]
      try {
        loaded = await Promise.all(nums.map((n) => pdf.getPage(n)))
      } catch {
        return
      }
      if (destroyed) return
      loaded.forEach((page, i) => {
        const st = states[nums[i]! - 1]!
        if (!st.sized) {
          const before = `${st.pointWidth}x${st.pointHeight}`
          setPointSize(st, page)
          if (before !== `${st.pointWidth}x${st.pointHeight}`) relayout(st)
        }
        page.cleanup()
      })
    }
  }
  void sizePages()

  const navigate = (page: number): void => {
    if (options.onNavigate) options.onNavigate(page)
    else pages[page - 1]?.scrollIntoView({ block: 'start' })
  }
  const linkService = createLinkService({
    pdf,
    pageCount: pdf.numPages,
    getPage: () => {
      // Best effort: the first visible page.
      const v = [...visible].sort((a, b) => a - b)[0]
      return v !== undefined ? v + 1 : 1
    },
    navigate,
    externalLinkTarget: tuning.externalLinkTarget ?? '_blank',
  })

  /** Evict least-recently rendered pages beyond the cap (never visible ones). */
  function enforceCap(): void {
    while (renderedOrder.length > maxRendered) {
      const victim = renderedOrder.find((i) => !visible.has(i))
      if (victim === undefined) return
      discardPage(victim)
    }
  }

  async function renderPage(i: number): Promise<void> {
    const st = states[i]
    if (!st || st.rendering || signal?.aborted || destroyed) return
    st.rendering = true
    const generation = ++st.generation
    const stale = () => generation !== st.generation || signal?.aborted || destroyed
    try {
      const page = await pdf.getPage(i + 1)
      if (stale()) return
      if (!st.sized) {
        setPointSize(st, page)
        relayout(st)
      }
      const viewport = page.getViewport({ scale, rotation: effectiveRotation(page) })

      // Everything for this page is built into a frame and swapped in at the
      // end, so a re-render (zoom/rotate) never flashes an empty box.
      const frame = document.createElement('div')
      frame.className = 'odv-pdf-frame'
      frame.style.position = 'relative'

      const canvas = document.createElement('canvas')
      canvas.className = 'odv-pdf-canvas'
      canvas.style.display = 'block'
      canvas.style.width = '100%'
      canvas.style.height = 'auto'
      canvas.width = Math.floor(viewport.width * dpr)
      canvas.height = Math.floor(viewport.height * dpr)
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      frame.appendChild(canvas)

      // With forms, the fields are real inputs (see below), so the canvas leaves them out; pdf.js hands the
      // drawing of check boxes and radio buttons over to canvases of their own, which the layer places.
      const annotationCanvasMap = formsOn ? new Map<string, unknown>() : null
      await page.render({
        canvasContext: ctx,
        viewport,
        transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
        ...(formsOn ? { annotationMode: annotationMode('ENABLE_FORMS'), annotationCanvasMap } : {}),
      }).promise
      if (stale()) return

      if (wantText && typeof pdfjs.TextLayer === 'function') {
        try {
          const textEl = document.createElement('div')
          textEl.className = 'textLayer'
          frame.appendChild(textEl)
          const textLayer = new pdfjs.TextLayer({
            textContentSource: page.streamTextContent({ includeMarkedContent: true }),
            container: textEl,
            viewport,
          })
          await textLayer.render()
          if (!stale()) st.textLayer = textLayer
        } catch {
          /* Text layer is an enhancement — never let it break the render. */
        }
        if (stale()) return
      }

      // Above the text layer, below the link layer; rebuilt with the page every time it is rendered again.
      const annotLayer = annot?.createLayer(i + 1)
      if (annotLayer) frame.appendChild(annotLayer)

      if ((wantLinks || formsOn) && typeof pdfjs.AnnotationLayer === 'function') {
        let all: any[] = []
        try {
          all = await page.getAnnotations({ intent: 'display' })
        } catch {
          /* Links and fields are an enhancement. */
        }
        if (stale()) return

        /** Build the annotation layer; with `withForms`, fields are inputs. Removes its element again if it throws. */
        const buildLayer = async (withForms: boolean): Promise<void> => {
          const annotations = all.filter(
            (a: any) =>
              (wantLinks && a?.subtype === 'Link') || (withForms && (a?.subtype === 'Widget' || drawsOwnCanvas(a))),
          )
          if (annotations.length === 0) return
          if (withForms) {
            for (const a of annotations) {
              // Without scripting there is nothing to format a value, so a text field shows what is stored:
              // pdf.js would otherwise show the text painted in the file's appearance, even after an edit.
              if (a.subtype === 'Widget') a.textContent = null
              // No note popup for an annotation that only keeps its own canvas (see `drawsOwnCanvas`).
              else if (drawsOwnCanvas(a)) a.contentsObj = a.richText = null
            }
          }
          const div = document.createElement('div')
          div.className = 'annotationLayer'
          frame.appendChild(div)
          try {
            const layerViewport = viewport.clone({ dontFlip: true })
            const layer = new pdfjs.AnnotationLayer({
              div,
              page,
              viewport: layerViewport,
              accessibilityManager: null,
              annotationCanvasMap: withForms ? annotationCanvasMap : null,
              annotationEditorUIManager: null,
              structTreeLayer: null,
              commentManager: null,
              linkService,
              annotationStorage: withForms ? pdf.annotationStorage : null,
            })
            await layer.render({
              annotations,
              div,
              page,
              viewport: layerViewport,
              linkService,
              renderForms: withForms,
              enableScripting: false,
              hasJSActions: false,
              fieldObjects: withForms ? (fieldObjects ?? undefined) : undefined,
              imageResourcesPath: '',
            })
            if (withForms) {
              nameFormInputs(div, annotations)
              keepOwnCanvasOnly(div, annotations)
            }
          } catch (err) {
            div.remove()
            throw err
          }
        }

        try {
          await buildLayer(formsOn)
        } catch {
          if (formsOn && !stale()) {
            // The fields could not be built: draw this page as a static one (the file's own look, no inputs).
            if (!formsLayerWarned) {
              formsLayerWarned = true
              warn({
                code: 'pdf/forms-layer-failed',
                format: 'pdf',
                message: 'The form fields of a PDF page could not be built; the page is shown without editable fields.',
              })
            }
            try {
              ctx.save()
              ctx.setTransform(1, 0, 0, 1, 0, 0)
              ctx.clearRect(0, 0, canvas.width, canvas.height)
              ctx.restore()
              await page.render({
                canvasContext: ctx,
                viewport,
                transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
              }).promise
              if (!stale()) await buildLayer(false)
            } catch {
              /* Links are an enhancement. */
            }
          }
        }
        if (stale()) return
      }

      // Swap: the reserved box (or the previous raster) is replaced atomically.
      st.el.style.aspectRatio = ''
      st.el.replaceChildren(frame)
      if (annotLayer) annot!.commitLayer(i + 1, annotLayer) // from here on it is kept up to date (and brought up to date now)
      st.resize?.disconnect()
      syncScaleFactor(st)
      if (typeof ResizeObserver === 'function') {
        st.resize = new ResizeObserver(() => syncScaleFactor(st))
        st.resize.observe(st.el)
      }
      st.rendered = true
      const idx = renderedOrder.indexOf(i)
      if (idx >= 0) renderedOrder.splice(idx, 1)
      renderedOrder.push(i)
      enforceCap()
      page.cleanup()
      for (const l of renderedListeners) l(i + 1)
    } catch {
      /* Leave the page as a reserved placeholder; it can render on retry. */
    } finally {
      if (generation === st.generation) st.rendering = false
    }
  }

  /** Free a rendered page's layers to bound memory; keep its reserved box. */
  function discardPage(i: number): void {
    const st = states[i]
    if (!st) return
    st.generation++
    st.rendering = false
    if (!st.rendered) return
    st.resize?.disconnect()
    st.resize = undefined
    st.textLayer = undefined
    annot?.disposeLayer(i + 1)
    st.el.replaceChildren()
    st.rendered = false
    const w = boxPointWidth(st) * scale
    const h = boxPointHeight(st) * scale
    st.el.style.aspectRatio = `${w} / ${h}`
    const idx = renderedOrder.indexOf(i)
    if (idx >= 0) renderedOrder.splice(idx, 1)
  }

  /** Re-lay out every page and re-render the ones near the viewport. */
  async function rerenderAll(): Promise<void> {
    for (let i = 0; i < states.length; i++) {
      const st = states[i]!
      st.generation++ // cancel in-flight renders at the old geometry
      st.rendering = false
      relayout(st)
    }
    const targets = [...visible].sort((a, b) => a - b)
    for (const i of targets) {
      // Keep the old raster on screen (scaled by CSS) until the new one lands.
      const st = states[i]!
      st.rendered = false
      const idx = renderedOrder.indexOf(i)
      if (idx >= 0) renderedOrder.splice(idx, 1)
    }
    await Promise.all(targets.map((i) => renderPage(i)))
  }

  fieldObjects = await fieldObjectsRead
  formsOn = fieldObjects !== null
  if (signal?.aborted || destroyed) {
    void loadingTask.destroy?.()
    throw new DOMException('Aborted', 'AbortError')
  }

  // Lazily render pages near the viewport. Root is the nearest scrollable
  // ancestor (the paginated stage, or the page itself in plain mode).
  let io: IntersectionObserver | undefined
  if (typeof IntersectionObserver === 'function') {
    io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const i = Number((e.target as HTMLElement).dataset.odvPage) - 1
          if (e.isIntersecting) {
            visible.add(i)
            void renderPage(i)
          } else {
            visible.delete(i)
            discardPage(i)
          }
        }
      },
      { root: findScrollParent(wrapper), rootMargin: '300% 0px' },
    )
    states.forEach((st) => io!.observe(st.el))
  } else {
    // No IntersectionObserver (old/SSR): render everything eagerly.
    for (let i = 0; i < states.length; i++) {
      visible.add(i)
      await renderPage(i)
    }
  }

  const onPageRendered = (listener: (page: number) => void): (() => void) => {
    renderedListeners.add(listener)
    return () => {
      renderedListeners.delete(listener)
    }
  }

  const search = wantText
    ? createPdfSearchProvider({
        pdf,
        numPages: pdf.numPages,
        getTextLayer: (page) => {
          const st = states[page - 1]
          return st?.rendered && st.textLayer ? { textDivs: st.textLayer.textDivs as HTMLElement[] } : undefined
        },
        ensureRendered: async (page) => {
          const i = page - 1
          if (states[i]?.rendered) return
          await renderPage(i)
        },
        onPageRendered,
        signal,
      })
    : undefined

  const thumbnails = createPdfThumbnailProvider({
    pdf,
    numPages: pdf.numPages,
    rotation: () => rotation,
    signal,
  })

  if (formsOn) {
    forms = createFormSession({
      pdf,
      bytes,
      wholeBytes: rangeTransport ? async () => (await pdf.getData()) as Uint8Array : undefined,
      fieldObjects: fieldObjects!,
      root: wrapper,
      onChange: options.onFormChange,
      redraw: rerenderAll,
    })
  }

  const outlineRoots = await outlineNodes
  const outline = outlineRoots
    ? createPdfOutlineProvider({ pdf, nodes: outlineRoots, pages, rotation: () => rotation })
    : undefined

  return {
    type: 'pdf',
    meta: { type: 'pdf', pageCount: pdf.numPages },
    pages,
    search,
    thumbnails,
    outline,
    async setScale(next: number) {
      if (!(next > 0) || next === scale) return
      scale = next
      await rerenderAll()
    },
    async rotate(next: Rotation) {
      const r = (((next % 360) + 360) % 360) as Rotation
      if (r === rotation) return
      rotation = r
      linkService.rotation = r
      await rerenderAll()
    },
    onPageRendered,
    ...(forms && {
      getFormFields: () => forms!.fields(),
      getFormValues: () => forms!.values(),
      setFormValues: (values: Record<string, PdfFormValue>) => forms!.set(values),
      getFilledBytes: () => forms!.save(),
      hasFormChanges: () => forms!.changed(),
    }),
    ...(annot && {
      getAnnotations: annot.getAnnotations,
      setAnnotations: annot.setAnnotations,
      addAnnotation: annot.addAnnotation,
      updateAnnotation: annot.updateAnnotation,
      removeAnnotation: annot.removeAnnotation,
      setAnnotationTool: annot.setTool,
    }),
    /** Text straight from pdf.js, so unrendered (virtualized) pages work too. */
    async getText(page, signal) {
      const read = async (n: number): Promise<string> => {
        if (n < 1 || n > pdf.numPages) return ''
        const p = await pdf.getPage(n)
        try {
          const content = await p.getTextContent()
          return pdfItemsText(content.items)
        } finally {
          p.cleanup()
        }
      }
      if (page !== undefined) return read(page)
      const parts: string[] = []
      for (let n = 1; n <= pdf.numPages; n++) {
        if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
        parts.push(await read(n))
      }
      return joinPages(parts)
    },
    /** One page as a JPEG at `dpi`, oriented as on screen: its own `/Rotate` plus the user's rotation (used to print with a watermark). */
    async renderPageImage(pageNumber, { dpi, signal: abortSignal }) {
      const p = await pdf.getPage(pageNumber)
      try {
        if (abortSignal?.aborted) throw new DOMException('Aborted', 'AbortError')
        const viewport = p.getViewport({ scale: dpi / 72, rotation: effectiveRotation(p) })
        const canvas = document.createElement('canvas')
        canvas.width = Math.max(1, Math.floor(viewport.width))
        canvas.height = Math.max(1, Math.floor(viewport.height))
        const ctx = canvas.getContext('2d')
        if (!ctx) throw new Error('Canvas 2D is not available.')
        ctx.fillStyle = '#fff' // JPEG has no alpha
        ctx.fillRect(0, 0, canvas.width, canvas.height)
        // With forms, the printout shows the values the reader entered (the storage), not the file's own.
        await p.render({
          canvasContext: ctx,
          viewport,
          ...(formsOn ? { annotationMode: annotationMode('ENABLE_STORAGE') } : {}),
        }).promise
        if (abortSignal?.aborted) throw new DOMException('Aborted', 'AbortError')
        if (annot) {
          // The image is turned like the page on screen (its own /Rotate plus the user's); annotations are stored on
          // the page as pdf.js lays it out at rotation 0, so paint at that same turn.
          const base = p.getViewport({ scale: 1, rotation: 0 })
          const turn = annotationTurn(p.rotate, rotation)
          paintHighlights(ctx, annot.onPage(pageNumber), { width: base.width, height: base.height }, turn, dpi / 72)
        }
        const blob: Blob | null = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92))
        canvas.width = canvas.height = 0 // free the backing store now
        if (!blob) throw new Error('Could not encode the page image.')
        return { blob, width: (viewport.width / dpi) * 96, height: (viewport.height / dpi) * 96 }
      } finally {
        p.cleanup()
      }
    },
    // Only a PDF read in pieces lacks `bytes`; pdf.js fetches whatever is still missing, then hands over the file.
    getBytes: rangeTransport ? async () => (await pdf.getData()) as Uint8Array : undefined,
    destroy() {
      destroyed = true
      rangeTransport?.abort()
      try {
        annot?.destroy()
        io?.disconnect()
        states.forEach((st) => st.resize?.disconnect())
        renderedListeners.clear()
        forms?.destroy()
        thumbnails.destroy?.()
        // v6: the loading task owns the document; destroying it frees the worker side.
        void loadingTask.destroy?.()
      } catch {
        /* ignore */
      }
      container.replaceChildren()
    },
  }
}

/** Map pdf.js load failures to structured errors. */
function mapLoadError(err: unknown): Error {
  const e = err as { name?: string; message?: string; code?: number }
  if (err instanceof PasswordCancelled || e?.name === 'PasswordCancelled') {
    return new RenderError(
      'This PDF is password-protected and no password was supplied.',
      'PDF_PASSWORD_REQUIRED',
      'pdf',
      { reason: 'cancelled' },
    )
  }
  if (e?.name === 'PasswordException') {
    const incorrect = /incorrect/i.test(e.message ?? '') || e.code === 2
    return new RenderError(
      incorrect
        ? 'The password for this PDF is incorrect.'
        : 'This PDF is password-protected. Provide `pdf.password`.',
      'PDF_PASSWORD_REQUIRED',
      'pdf',
      { reason: incorrect ? 'incorrect' : 'need' },
    )
  }
  if (e?.name === 'InvalidPDFException') {
    return new RenderError(`Invalid or corrupt PDF: ${e.message ?? ''}`.trim(), 'PDF_INVALID', 'pdf', {
      cause: err,
    })
  }
  return err instanceof Error ? err : new Error(String(err))
}

/**
 * An annotation pdf.js draws onto a canvas of its own when forms are on (the NoRotate flag: Acrobat sticky notes, stamps,
 * ink, free text). Without a layer element to place it in, that canvas would be dropped and the annotation would vanish.
 */
function drawsOwnCanvas(a: any): boolean {
  return !!a?.hasOwnCanvas && !a.noHTML && a.subtype !== 'Widget' && a.subtype !== 'Link' && a.subtype !== 'Popup'
}

/**
 * Such an annotation is only there to carry its canvas: drop what pdf.js's element adds next to it (an icon image, a
 * popup trigger, shapes) so the page looks as it did before forms, and let clicks through to the page.
 */
function keepOwnCanvasOnly(layer: HTMLElement, annotations: readonly any[]): void {
  for (const a of annotations) {
    if (!drawsOwnCanvas(a)) continue
    const section = layer.querySelector<HTMLElement>(`[data-annotation-id="${a.id}"]`)
    if (!section) continue
    for (const child of Array.from(section.children)) if (child.nodeName !== 'CANVAS') child.remove()
    section.classList.add('odvOwnCanvas')
    section.removeAttribute('tabindex') // pdf.js makes the note a tab stop; it is only a picture here
  }
}

/** Nearest scrollable ancestor, or null (the viewport) if none. */
function findScrollParent(el: HTMLElement): HTMLElement | null {
  let p = el.parentElement
  while (p) {
    const oy = getComputedStyle(p).overflowY
    if (oy === 'auto' || oy === 'scroll') return p
    p = p.parentElement
  }
  return null
}
