import type { RenderMessages } from '../messages'
import type { RenderWarning } from '../types'
import { readSelection, trackSelection, type SelectionContext } from '../viewer/selection'
import type { DocumentSelection } from '../viewer/types'
import { createLayerElement, fillLayer, ANNOT_ID_ATTR, type LayerContext } from './layer'
import {
  ANNOTATION_LIMITS,
  invalidWarning,
  isValidColor,
  parseAnnotationsLoose,
  displaySize,
  fractionRectToPage,
  rectContains,
  rectFromDisplay,
  rectToDisplay,
  roundPt,
  type PageSize,
  type Rotation,
} from './model'
import { createAnnotationStore } from './store'
import { createCommentDialog, createSelectionMenu, type AnchorRect, type CloseReason } from './ui'
import type {
  Annotation,
  AnnotateOptions,
  AnnotationChange,
  AnnotationLoadResult,
  AnnotationPatch,
  AnnotationRect,
  AnnotationTool,
  NewAnnotation,
} from './types'

export interface ManagerInput {
  /** The element the document is rendered in (selections outside it are not annotated). */
  host: HTMLElement
  /** The page elements, in order (virtualized: a page may be an empty box). */
  pages: () => HTMLElement[]
  pageCount: number
  /** Size of a page in points as annotations are stored on it (before any rotation); `undefined` when not known. */
  pageSize: (page: number) => PageSize | undefined
  /** The clockwise turn from that stored page to the page as drawn: the page's own rotation plus the view's. */
  rotation: (page: number) => Rotation
  options: AnnotateOptions
  messages: RenderMessages
  /** A list to start with (validated; invalid entries, or a value that is not a list, are reported through `onWarning`). */
  initial?: unknown
  onChange?: (list: Annotation[], change: AnnotationChange) => void
  onWarning?: (warning: Omit<RenderWarning, 'format'>) => void
  onToolChange?: (tool: AnnotationTool) => void
}

export interface AnnotationManager {
  /** A drawn layer for a page that is being (re)rendered; the renderer puts it into the page. */
  createLayer(page: number): HTMLElement
  /** The layer made by {@link createLayer} is now in the page: keep it up to date from here on (and bring it up to date now). */
  commitLayer(page: number, layer: HTMLElement): void
  /** The page lost its content (virtualization): forget its layer. */
  disposeLayer(page: number): void
  /** The highlights and notes of one page (for printing). */
  onPage(page: number): readonly Annotation[]
  getAnnotations(): Annotation[]
  setAnnotations(list: readonly unknown[]): AnnotationLoadResult
  addAnnotation(input: NewAnnotation): Annotation
  updateAnnotation(id: string, patch: AnnotationPatch): Annotation | null
  removeAnnotation(id: string): boolean
  setTool(tool: AnnotationTool): void
  getTool(): AnnotationTool
  destroy(): void
}

/** Points of slack when deciding whether a click is on a highlight. */
const HIT_SLOP = 1
const TOOL_CLASS = 'odv-annot-tool-note'

const clone = (a: Annotation): Annotation => ({ ...a, rects: a.rects.map((r) => ({ ...r })) })

/** Collapse whitespace so a quote reads as one line, and bound it. */
const tidyQuote = (text: string): string => text.replace(/\s+/g, ' ').trim().slice(0, ANNOTATION_LIMITS.maxQuote)

/**
 * Glues the annotation list to the page DOM: draws the layers, offers the selection menu and the comment dialog,
 * handles clicks (open a highlight, place a note) and the keyboard, and reports changes. It knows nothing about
 * pdf.js: the renderer tells it how big a page is and which element is page N.
 */
/** The options with anything unusable taken out (and a warning for it), so no click or key handler can throw over them. */
function sanitizeOptions(o: AnnotateOptions, warn?: ManagerInput['onWarning']): AnnotateOptions {
  const out: AnnotateOptions = { ...o, readOnly: !!o.readOnly }
  const bad = (name: string, why: string): void => {
    warn?.({ code: 'annotations/option', message: `annotate.${name} ${why}; it is ignored.` })
  }
  if (out.color !== undefined && !isValidColor(out.color)) {
    bad('color', 'must be a hex colour such as "#ffeb3b"')
    delete out.color
  }
  if (out.author !== undefined && (typeof out.author !== 'string' || out.author.length > ANNOTATION_LIMITS.maxAuthor)) {
    bad('author', `must be a string of at most ${ANNOTATION_LIMITS.maxAuthor} characters`)
    delete out.author
  }
  return out
}

export function createAnnotationManager(input: ManagerInput): AnnotationManager {
  const { host, messages } = input
  const options = sanitizeOptions(input.options, input.onWarning)
  const readOnly = !!options.readOnly
  const store = createAnnotationStore({ pageCount: input.pageCount, options })
  const menu = createSelectionMenu(host, messages)
  const dialog = createCommentDialog(host, messages)
  const layers = new Map<number, HTMLElement>()
  let tool: AnnotationTool = 'select'
  let destroyed = false
  /** The annotation whose comment dialog is open, if it is an existing one. */
  let openId: string | undefined

  const sizeOf = (page: number): PageSize => input.pageSize(page) ?? { width: 612, height: 792 }
  const layerContext = (page: number): LayerContext => ({
    size: sizeOf(page),
    rotation: input.rotation(page),
    messages,
    open: (id) => openAnnotation(id),
  })

  function refresh(page: number): void {
    const layer = layers.get(page)
    if (layer) fillLayer(layer, store.onPage(page), layerContext(page))
  }

  function warnInvalid(result: AnnotationLoadResult, reasons: string[]): void {
    const w = invalidWarning(result.skipped, reasons)
    if (w) input.onWarning?.(w)
  }

  /** Load a list from the host: one warning for everything that was skipped (not an array, invalid, beyond the last page, ...). */
  function load(list: unknown, strict: boolean): AnnotationLoadResult {
    const loose = strict ? { annotations: list as unknown[], skipped: 0, reasons: [] as string[] } : parseAnnotationsLoose(list)
    const reasons = [...loose.reasons]
    const result = store.set(loose.annotations, reasons)
    const out = { loaded: result.loaded, skipped: result.skipped + loose.skipped }
    warnInvalid(out, reasons.slice(0, 5))
    return out
  }

  store.subscribe((e) => {
    if (destroyed) return
    if (e.kind === 'set') {
      // A dialog for an annotation that is gone or different would act on stale data; a new-annotation draft stays.
      const open = openId ? store.get(openId) : undefined
      if (openId && !open) dialog.close('dismiss')
      for (const page of e.pages) refresh(page)
      return
    }
    refresh(e.annotation.page)
    if (e.kind === 'update' && e.previous.page !== e.annotation.page) refresh(e.previous.page)
    input.onChange?.(store.list(), {
      type: e.kind,
      annotation: clone(e.annotation),
      ...(e.kind === 'update' ? { previous: clone(e.previous) } : {}),
      source: e.source,
    })
  })

  if (input.initial !== undefined) load(input.initial, false)

  // --- Geometry on screen ---------------------------------------------------------------------------------------

  /** The viewport rectangle of a rectangle given in page points, or null when the page has no box on screen. */
  function screenRect(page: number, rect: AnnotationRect): AnchorRect | null {
    const el = input.pages()[page - 1]
    if (!el) return null
    const box = el.getBoundingClientRect()
    if (!(box.width > 0 && box.height > 0)) return null
    const size = sizeOf(page)
    const rot = input.rotation(page)
    const d = rectToDisplay(rect, size, rot)
    const s = displaySize(size, rot)
    const left = box.left + (d.x / s.width) * box.width
    const top = box.top + (d.y / s.height) * box.height
    return { left, top, right: left + (d.w / s.width) * box.width, bottom: top + (d.h / s.height) * box.height }
  }

  /**
   * Where the dialog hangs. Off screen is fine (the dialog clamps itself to the viewport edge, so a draft survives a
   * scroll); `null` (page hidden, annotation gone) leaves it where it was.
   */
  const anchorFor = (page: () => number, rect: () => AnnotationRect | null) => (): AnchorRect | null => {
    const r = rect()
    return r ? screenRect(page(), r) : null
  }

  /** Page index and page point under a pointer event, or null. */
  function pointOnPage(e: MouseEvent): { page: number; x: number; y: number } | null {
    const target = e.target as Node | null
    const pages = input.pages()
    const i = pages.findIndex((p) => p.contains(target))
    if (i < 0) return null
    const box = pages[i]!.getBoundingClientRect()
    if (!(box.width > 0 && box.height > 0)) return null
    const page = i + 1
    const size = sizeOf(page)
    const rot = input.rotation(page)
    const s = displaySize(size, rot)
    const p = rectFromDisplay(
      { x: ((e.clientX - box.left) / box.width) * s.width, y: ((e.clientY - box.top) / box.height) * s.height, w: 0, h: 0 },
      size,
      rot,
    )
    return { page, x: p.x, y: p.y }
  }

  // --- Focus ----------------------------------------------------------------------------------------------------

  function markerOf(id: string): HTMLElement | null {
    for (const layer of layers.values()) {
      for (const el of Array.from(layer.children)) if (el.getAttribute(ANNOT_ID_ATTR) === id) return el as HTMLElement
    }
    return null
  }

  function focusPage(page: number): void {
    const el = input.pages()[page - 1]
    if (!el) return
    if (!el.hasAttribute('tabindex')) el.tabIndex = -1
    try {
      el.focus({ preventScroll: true })
    } catch {
      /* focus is a courtesy */
    }
  }

  /** After the dialog closed: put focus back in the page (an outside click keeps the focus it chose). */
  function returnFocus(reason: CloseReason, page: number, id?: string): void {
    if (reason === 'dismiss' || destroyed) return
    const marker = id && reason !== 'delete' ? markerOf(id) : null
    if (marker) marker.focus({ preventScroll: true })
    else focusPage(page)
  }

  // --- Dialog ---------------------------------------------------------------------------------------------------

  function openAnnotation(id: string, edit = false): void {
    const a = store.get(id)
    if (!a) return
    menu.hide()
    openId = id
    dialog.open({
      annotation: a,
      edit: edit && !readOnly,
      readOnly,
      comment: a.comment,
      anchor: anchorFor(
        () => store.get(id)?.page ?? a.page,
        () => {
          const cur = store.get(id)
          if (!cur) return null
          const r = cur.rects[0]!
          return cur.type === 'note' ? r : { x: r.x + r.w, y: r.y, w: 0, h: r.h }
        },
      ),
      onSave: (comment) => {
        // Saving what is already there changes nothing (no new updatedAt, no event).
        const cur = store.get(id)
        if (cur && comment !== (cur.comment ?? '')) store.update(id, { comment }, 'user')
      },
      onDelete: () => {
        store.remove(id, 'user')
      },
      onClose: (reason) => {
        openId = undefined
        returnFocus(reason, store.get(id)?.page ?? a.page, id)
      },
    })
  }

  /** `store.add` for the user's own actions: a failure (limits) is a warning, never an exception in an event handler. */
  function addByUser(a: NewAnnotation): Annotation | undefined {
    try {
      return store.add(a, 'user')
    } catch (err) {
      input.onWarning?.({ code: 'annotations/limit', message: `The annotation could not be added: ${err instanceof Error ? err.message : String(err)}` })
      return undefined
    }
  }

  function placeNote(page: number, x: number, y: number): void {
    menu.hide()
    if (!store.canAdd([1])) return void input.onWarning?.({ code: 'annotations/limit', message: 'The annotation could not be added: the document has too many annotations.' })
    const point = { x: roundPt(x), y: roundPt(y), w: 0, h: 0 }
    let created: string | undefined
    dialog.open({
      edit: true,
      readOnly: false,
      anchor: anchorFor(() => page, () => point),
      onSave: (comment) => {
        if (comment) created = addByUser({ type: 'note', page, rects: [point], comment })?.id
      },
      onClose: (reason) => returnFocus(reason, page, created),
    })
  }

  // --- Selection -> annotations ---------------------------------------------------------------------------------

  const selectionContext: SelectionContext = {
    host,
    pages: input.pages,
    currentPage: () => 1,
    rotation: (page) => input.rotation(page ?? 1),
  }

  interface Pending {
    page: number
    rects: AnnotationRect[]
    quote: string
  }

  /** One group of page rectangles (and the text they cover) per page the selection touches. */
  function pendingFrom(sel: DocumentSelection): Pending[] {
    const byPage = new Map<number, AnnotationRect[]>()
    for (const f of sel.rects) {
      const size = input.pageSize(f.page)
      if (!size) continue
      const r = fractionRectToPage(f, size)
      const rect = { x: roundPt(r.x), y: roundPt(r.y), w: roundPt(r.w), h: roundPt(r.h) }
      if (!(rect.w > 0 && rect.h > 0)) continue
      const list = byPage.get(f.page) ?? []
      if (list.length < ANNOTATION_LIMITS.maxRects) list.push(rect)
      byPage.set(f.page, list)
    }
    const pages = [...byPage.keys()].sort((a, b) => a - b)
    return pages.map((page) => ({ page, rects: byPage.get(page)!, quote: tidyQuote(quoteOnPage(sel, page, pages.length)) }))
  }

  /** The selected text that lies on `page` (the whole text when the selection is on one page). */
  function quoteOnPage(sel: DocumentSelection, page: number, pageTotal: number): string {
    if (pageTotal <= 1) return sel.text
    const el = input.pages()[page - 1]
    if (!el) return ''
    try {
      const r = sel.range.cloneRange()
      if (!el.contains(r.startContainer)) r.setStart(el, 0)
      if (!el.contains(r.endContainer)) r.setEnd(el, el.childNodes.length)
      return r.toString()
    } catch {
      return ''
    }
  }

  function hasRoom(pending: Pending[]): boolean {
    if (store.canAdd(pending.map((p) => p.rects.length))) return true
    input.onWarning?.({ code: 'annotations/limit', message: 'The annotation could not be added: the document has too many annotations or highlighted lines.' })
    return false
  }

  /** Add the highlights of a selection (one per page); returns the id of the first. */
  function addFromSelection(sel: DocumentSelection, comment?: string): string | undefined {
    const pending = pendingFrom(sel)
    // All or nothing: a selection over several pages is never added in part.
    if (!hasRoom(pending)) return undefined
    let first: Annotation | undefined
    pending.forEach((p, i) => {
      const a = addByUser({
        type: 'highlight',
        page: p.page,
        rects: p.rects,
        ...(p.quote ? { quote: p.quote } : {}),
        ...(i === 0 && comment ? { comment } : {}),
      })
      first ??= a
    })
    document.getSelection()?.removeAllRanges()
    menu.hide()
    if (first) markerOf(first.id)?.focus({ preventScroll: true })
    return first?.id
  }

  function commentOnSelection(sel: DocumentSelection): void {
    const pending = pendingFrom(sel)
    const first = pending[0]
    if (!first || !hasRoom(pending)) return
    menu.hide()
    const last = first.rects[first.rects.length - 1]!
    const target = { x: last.x, y: last.y, w: last.w, h: last.h }
    let created: string | undefined
    dialog.open({
      edit: true,
      readOnly: false,
      anchor: anchorFor(() => first.page, () => target),
      onSave: (comment) => {
        created = addFromSelection(sel, comment || undefined)
      },
      onClose: (reason) => returnFocus(reason, first.page, created),
    })
  }

  const selectionAnchor = (sel: DocumentSelection | null): AnchorRect | null => {
    if (!sel) return null
    const rects = Array.from(sel.range.getClientRects()).filter((r) => r.width > 0 && r.height > 0)
    const r = rects[rects.length - 1] ?? sel.range.getBoundingClientRect()
    return r.width || r.height ? { left: r.left, top: r.top, right: r.right, bottom: r.bottom } : null
  }

  function showMenu(sel: DocumentSelection): void {
    const anchor = selectionAnchor(sel)
    if (!anchor || dialog.isOpen()) return menu.hide()
    menu.show(anchor, { highlight: () => addFromSelection(sel), comment: () => commentOnSelection(sel) })
  }

  const stopTracking =
    !readOnly && typeof document !== 'undefined'
      ? trackSelection(selectionContext, (sel) => {
          if (destroyed) return
          if (sel && tool === 'select') showMenu(sel)
          else menu.hide()
        })
      : undefined

  // --- Tool -----------------------------------------------------------------------------------------------------

  function setTool(next: AnnotationTool): void {
    const value: AnnotationTool = next === 'note' && !readOnly ? 'note' : 'select'
    if (value === tool) return
    tool = value
    host.classList.toggle(TOOL_CLASS, tool === 'note')
    if (tool === 'note') menu.hide()
    input.onToolChange?.(tool)
  }

  // --- Events ---------------------------------------------------------------------------------------------------

  const onClick = (e: MouseEvent): void => {
    if (destroyed || e.button !== 0 || e.defaultPrevented) return
    const target = e.target as Element | null
    // Links (and form fields, when the page has them) keep their own clicks.
    if (!target || target.closest('a[href], .annotationLayer, button, input, select, textarea')) return
    // The end of a drag that selected text is not a click on the page.
    const sel = document.getSelection()
    if (sel && !sel.isCollapsed && host.contains(sel.anchorNode)) return
    // An unsaved draft is never replaced by a click elsewhere.
    if (dialog.isDirty()) return
    const at = pointOnPage(e)
    if (!at) return
    if (tool === 'note') {
      setTool('select')
      placeNote(at.page, at.x, at.y)
      return
    }
    const hit = [...store.onPage(at.page)]
      .reverse()
      .find((a) => a.type === 'highlight' && a.rects.some((r) => rectContains({ x: r.x - HIT_SLOP, y: r.y - HIT_SLOP, w: r.w + 2 * HIT_SLOP, h: r.h + 2 * HIT_SLOP }, at)))
    if (hit) openAnnotation(hit.id)
  }

  const onPointerDown = (e: PointerEvent): void => {
    const t = e.target as Node | null
    // A press outside closes the dialog, unless the user has typed something into it: that stays until saved or cancelled.
    if (dialog.isOpen() && !dialog.contains(t) && !dialog.isDirty()) dialog.close('dismiss')
  }

  /** Focus is in this viewer, on the page (or `body`), or on an element around it such as its scroll area: not in another control of the application. */
  const focusIsHere = (): boolean => {
    const a = document.activeElement
    return !a || a === document.body || a === document.documentElement || host.contains(a) || a.contains(host)
  }

  const onKeyDown = (e: KeyboardEvent): void => {
    if (destroyed) return
    if (e.key === 'Escape') {
      // Only when there is something of ours to dismiss (the dialog handles its own Escape).
      if (menu.isOpen()) {
        e.preventDefault()
        menu.hide()
      } else if (tool === 'note') {
        e.preventDefault()
        setTool('select')
      }
      return
    }
    // Alt+Shift+H highlights, Alt+Shift+C comments on, the selected text (the menu's two buttons, for the keyboard).
    if (readOnly || !e.altKey || !e.shiftKey || e.ctrlKey || e.metaKey) return
    if (e.code !== 'KeyH' && e.code !== 'KeyC') return
    if (!focusIsHere()) return
    const sel = readSelection(selectionContext)
    if (!sel) return
    e.preventDefault()
    if (e.code === 'KeyH') addFromSelection(sel)
    else commentOnSelection(sel)
  }

  let frame = 0
  const onViewportChange = (): void => {
    if (frame || destroyed) return
    frame = requestAnimationFrame(() => {
      frame = 0
      if (menu.isOpen()) menu.reposition(selectionAnchor(readSelection(selectionContext)))
      dialog.reposition()
    })
  }

  host.addEventListener('click', onClick)
  document.addEventListener('pointerdown', onPointerDown, true)
  document.addEventListener('keydown', onKeyDown)
  window.addEventListener('scroll', onViewportChange, { capture: true, passive: true })
  window.addEventListener('resize', onViewportChange)
  document.addEventListener('fullscreenchange', onViewportChange)

  return {
    createLayer(page) {
      const layer = createLayerElement(page)
      fillLayer(layer, store.onPage(page), layerContext(page))
      return layer
    },
    commitLayer(page, layer) {
      // Registered only now that the render that made it is the one on screen; what changed meanwhile is drawn now.
      layers.set(page, layer)
      fillLayer(layer, store.onPage(page), layerContext(page))
    },
    disposeLayer(page) {
      layers.delete(page)
    },
    onPage: (page) => store.onPage(page),
    getAnnotations: () => store.list(),
    setAnnotations: (list) => load(list, true),
    addAnnotation: (a) => store.add(a, 'api'),
    updateAnnotation: (id, patch) => store.update(id, patch, 'api'),
    removeAnnotation: (id) => store.remove(id, 'api'),
    setTool,
    getTool: () => tool,
    destroy() {
      destroyed = true
      stopTracking?.()
      host.removeEventListener('click', onClick)
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('scroll', onViewportChange, { capture: true })
      window.removeEventListener('resize', onViewportChange)
      document.removeEventListener('fullscreenchange', onViewportChange)
      if (frame) cancelAnimationFrame(frame)
      host.classList.remove(TOOL_CLASS)
      menu.destroy()
      dialog.destroy()
      layers.clear()
    },
  }
}

