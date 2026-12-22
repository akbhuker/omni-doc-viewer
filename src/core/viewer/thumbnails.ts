import { ensureStyles } from '../styles'
import { FOCUS_RING } from '../accent'
import { confine } from '../contain'
import type { RenderResult } from '../types'
import type { ViewerController } from './types'

export interface ThumbnailStripOptions {
  /** Element the strip renders into (its contents are replaced). */
  container: HTMLElement
  /** Thumbnail width in px. Default 120. */
  width?: number
  /** Accessible label per page. Default: the controller's `pageLabel` message ("Page N"). */
  label?: (page: number) => string
  /** Accessible name of the list. Default: the controller's `thumbnailsLabel` message ("Page thumbnails"). */
  listLabel?: string
}

export interface ThumbnailStrip {
  /** Rebuild from the controller's current document. */
  refresh(): void
  /** Move keyboard focus to the current page's thumbnail (the first one when none is current). */
  focus(): void
  destroy(): void
}

const THUMBS_CSS = `
.odv-thumbs{padding:10px;box-sizing:border-box;overflow:auto;
  background:var(--odv-bg,#f4f4f6);border-right:1px solid var(--odv-border,#ececef);
  font:500 11px/1 var(--odv-font,system-ui,sans-serif);color:var(--odv-fg-muted,#6b6b70)}
.odv-thumb-list{display:flex;flex-direction:column;gap:10px}
.odv-thumb{display:block;flex:0 0 auto;padding:4px;border:0;border-radius:6px;background:transparent;cursor:pointer;
  text-align:center;color:inherit;font:inherit}
.odv-thumb:hover .odv-thumb-frame{box-shadow:0 0 0 2px var(--odv-accent-ring,rgba(59,130,246,.35))}
.odv-thumb[aria-selected="true"] .odv-thumb-frame{box-shadow:0 0 0 2px var(--odv-accent,#3b82f6)}
.odv-thumb:focus-visible{outline:2px solid ${FOCUS_RING};outline-offset:1px}
.odv-thumb-frame{position:relative;margin:0 auto;overflow:hidden;background:var(--odv-page-bg,#fff);
  box-shadow:var(--odv-page-shadow,0 1px 3px rgba(0,0,0,.18));border-radius:2px}
.odv-thumb-content{pointer-events:none;user-select:none;-webkit-user-select:none}
.odv-thumb-content canvas,.odv-thumb-content img{display:block;width:100%;height:auto}
.odv-thumb-label{display:block;margin-top:5px}
.odv-thumb[aria-selected="true"] .odv-thumb-label{color:var(--odv-fg,#1d1d1f);font-weight:700}
@media (prefers-reduced-motion:reduce){.odv-thumbs,.odv-thumb,.odv-thumb-frame{transition:none!important;animation:none!important;scroll-behavior:auto!important}}
@media (forced-colors:active){
  .odv-thumb[aria-selected="true"] .odv-thumb-frame{outline:3px solid Highlight;outline-offset:1px}
  .odv-thumb:focus-visible{outline:2px solid CanvasText}
  .odv-thumb:focus-visible .odv-thumb-frame{outline:2px dashed CanvasText;outline-offset:3px}
}
`

/** A CSS length from an inline style, converted to px (pt/in/cm/mm supported). */
function cssPx(value: string): number | undefined {
  const m = /^\s*([\d.]+)(px|pt|in|cm|mm)?\s*$/.exec(value)
  if (!m) return undefined
  const n = parseFloat(m[1]!)
  const unit = m[2] ?? 'px'
  const per = { px: 1, pt: 96 / 72, in: 96, cm: 96 / 2.54, mm: 96 / 25.4 }[unit] ?? 1
  return n * per
}

/**
 * Natural (unscaled) size of a page element. Hidden pages (paged mode) have
 * no layout box, so callers pass a `reference` size measured from a visible
 * sibling — pages of one document normally share a size.
 */
function naturalSize(
  el: HTMLElement,
  reference?: { width: number; height: number },
  hostZoom = 1,
): { width: number; height: number } {
  // The page element's own box (unzoomed) is the truth; images/canvases
  // INSIDE a page (logos, photos) must never stand in for the page size.
  if (el instanceof HTMLImageElement && el.naturalWidth) return { width: el.naturalWidth, height: el.naturalHeight }
  if (el instanceof HTMLCanvasElement && el.width) {
    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1
    return { width: el.width / dpr, height: el.height / dpr }
  }
  const rect = el.getBoundingClientRect()
  if (rect.width > 0 && rect.height > 0) return { width: rect.width / hostZoom, height: rect.height / hostZoom }
  if (reference) return reference
  const w = cssPx(el.style.width) || el.offsetWidth
  const h = cssPx(el.style.height) || el.offsetHeight
  if (w && h) return { width: w, height: h }
  const canvas = el.querySelector('canvas')
  if (canvas?.width) {
    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1
    return { width: canvas.width / dpr, height: canvas.height / dpr }
  }
  const img = el.querySelector<HTMLImageElement>('img:not([data-odv-watermark])')
  if (img?.naturalWidth) return { width: img.naturalWidth, height: img.naturalHeight }
  return { width: w || 800, height: h || (w || 800) * 1.3 }
}

/** CSS `zoom` currently applied to the host (the controller's zoom). */
function zoomOf(host: HTMLElement): number {
  const z = parseFloat(getComputedStyle(host).getPropertyValue('zoom'))
  return Number.isFinite(z) && z > 0 ? z : 1
}

/** Size of the first page that currently has a layout box, if any. */
function referenceSize(pages: HTMLElement[], hostZoom: number): { width: number; height: number } | undefined {
  for (const p of pages) {
    const r = p.getBoundingClientRect()
    if (r.width > 0 && r.height > 0) return { width: r.width / hostZoom, height: r.height / hostZoom }
  }
  return undefined
}

/** Generic thumbnail: an inert, scaled clone of the page element. */
function cloneThumbnail(page: HTMLElement, width: number, size: { width: number; height: number }): HTMLElement {
  const { width: w, height: h } = size
  const clone = page.cloneNode(true) as HTMLElement
  clone.removeAttribute('id')
  clone.querySelectorAll('[id]').forEach((n) => n.removeAttribute('id'))
  clone.style.display = ''
  // cloneNode() leaves canvases blank — copy the bitmaps.
  const src = page.querySelectorAll('canvas')
  clone.querySelectorAll('canvas').forEach((c, i) => {
    const s = src[i]
    if (!s) return
    try {
      c.width = s.width
      c.height = s.height
      c.getContext('2d')?.drawImage(s, 0, 0)
    } catch {
      /* tainted or unsupported — leave blank */
    }
  })
  const wrap = document.createElement('div')
  wrap.className = 'odv-thumb-content'
  wrap.style.width = `${w}px`
  wrap.style.height = `${h}px`
  wrap.style.overflow = 'hidden'
  wrap.style.setProperty('zoom', String(width / Math.max(w, 1)))
  wrap.setAttribute('inert', '')
  // The clone keeps the document's own CSS, and a page that asks to be `position:fixed` would otherwise be
  // drawn over the sidebar and the application around it.
  confine(wrap)
  wrap.appendChild(clone)
  return wrap
}

/** Quiet time (ms) after the last change to a page before its thumbnail is made again. */
const REFRESH_QUIET_MS = 250
/** A page that never goes quiet (an animation) still gets its thumbnail made again this often (ms). */
const REFRESH_MAX_WAIT_MS = 1000
/** How many times one thumbnail is made again after its first render; a page that keeps changing is then left as it is. */
const MAX_REFRESHES = 8

/**
 * Whether a change to a page can alter how it looks. The viewer's own writes are not the document's change: the
 * watermark overlay (which the viewer may restyle on zoom or put back after tampering) and the page element's own
 * attributes (paged mode toggles its `display`, the zoom sets its size).
 */
function changesContent(records: MutationRecord[], page: HTMLElement): boolean {
  return records.some((r) => {
    if (r.target === page && r.type === 'attributes') return false
    const el = r.target instanceof Element ? r.target : r.target.parentElement
    if (el?.closest('[data-odv-watermark]')) return false
    if (r.type === 'childList') {
      const nodes = [...r.addedNodes, ...r.removedNodes]
      if (nodes.length > 0 && nodes.every((n) => n instanceof Element && n.hasAttribute('data-odv-watermark'))) return false
    }
    return true
  })
}

/**
 * A lazily-rendered thumbnail strip bound to a viewer controller: one button
 * per page, rendered as it scrolls into view, highlighting and following the
 * current page, and navigating on click. Uses the renderer's
 * `ThumbnailProvider` when it has one, else a scaled clone of the page.
 */
export function createThumbnailStrip(controller: ViewerController, opts: ThumbnailStripOptions): ThumbnailStrip {
  const { container } = opts
  const width = opts.width ?? 120
  const messages = controller.getMessages()
  const label = opts.label ?? messages.pageLabel
  ensureStyles('odv-thumbs-styles', THUMBS_CSS)
  container.classList.add('odv-thumbs')

  // One list of options (WAI-ARIA listbox): a single tab stop (the current page), arrow keys move within it, and
  // Enter / Space on a thumbnail go to that page.
  const list = document.createElement('div')
  list.className = 'odv-thumb-list'
  list.setAttribute('role', 'listbox')
  list.setAttribute('aria-orientation', 'vertical')
  list.setAttribute('aria-label', opts.listLabel ?? messages.thumbnailsLabel)
  container.replaceChildren(list)
  let tabStop = 0

  let result: RenderResult | null = null
  let buttons: HTMLButtonElement[] = []
  let io: IntersectionObserver | undefined
  let generation = 0
  /**
   * For each thumbnail that is a copy of its page: what watches the page for later changes. A copy is a snapshot, and
   * a page often is not finished when it is made (the PowerPoint engine draws a chart in a timeout after load), so a
   * change to the page makes the copy again. Only the thumbnails that exist are watched, and nothing runs while a page
   * is still.
   */
  const watchers = new Map<number, { stop(): void }>()

  function unwatch(i: number): void {
    watchers.get(i)?.stop()
    watchers.delete(i)
  }

  function unwatchAll(): void {
    for (const w of Array.from(watchers.values())) w.stop()
    watchers.clear()
  }

  /** Make the copy of page `i` again when the page changes (debounced), up to {@link MAX_REFRESHES} times. */
  function watch(i: number, page: HTMLElement): void {
    unwatch(i)
    if (typeof MutationObserver !== 'function') return
    const r = result
    let refreshes = 0
    let quiet: ReturnType<typeof setTimeout> | undefined
    let late: ReturnType<typeof setTimeout> | undefined
    const stop = (): void => {
      mo.disconnect()
      clearTimeout(quiet)
      clearTimeout(late)
      if (watchers.get(i) === handle) watchers.delete(i)
    }
    const handle = { stop }
    const refresh = (): void => {
      clearTimeout(quiet)
      clearTimeout(late)
      quiet = late = undefined
      const frame = buttons[i]?.querySelector<HTMLElement>('.odv-thumb-frame')
      const old = frame?.querySelector('.odv-thumb-content')
      if (!r || r !== result || !old) return stop()
      try {
        const hz = zoomOf(controller.host)
        old.replaceWith(cloneThumbnail(page, width, naturalSize(page, referenceSize(r.pages ?? [], hz), hz)))
      } catch {
        /* keep the copy there is */
      }
      // Reading the page to copy it is not a change to it; drop what was queued meanwhile.
      mo.takeRecords()
      if (++refreshes >= MAX_REFRESHES) stop()
    }
    const mo = new MutationObserver((records) => {
      if (!changesContent(records, page)) return
      clearTimeout(quiet)
      quiet = setTimeout(refresh, REFRESH_QUIET_MS)
      late ??= setTimeout(refresh, REFRESH_MAX_WAIT_MS)
    })
    mo.observe(page, { subtree: true, childList: true, attributes: true, characterData: true })
    watchers.set(i, handle)
  }

  function discard(i: number): void {
    unwatch(i)
    const frame = buttons[i]?.querySelector('.odv-thumb-frame')
    frame?.querySelector('.odv-thumb-content')?.remove()
  }

  async function render(i: number): Promise<void> {
    const r = result
    const btn = buttons[i]
    if (!r || !btn) return
    const frame = btn.querySelector<HTMLElement>('.odv-thumb-frame')!
    if (frame.querySelector('.odv-thumb-content')) return
    const gen = generation
    let content: HTMLElement | undefined
    let copyOf: HTMLElement | undefined
    try {
      if (r.thumbnails) {
        const el = await r.thumbnails.render(i, { width })
        content = document.createElement('div')
        content.className = 'odv-thumb-content'
        confine(content)
        content.appendChild(el)
      } else if (r.pages?.[i]) {
        const page = r.pages[i]!
        const hz = zoomOf(controller.host)
        content = cloneThumbnail(page, width, naturalSize(page, referenceSize(r.pages, hz), hz))
        copyOf = page
      }
    } catch {
      return
    }
    if (!content || gen !== generation || r !== result) return
    frame.style.aspectRatio = ''
    frame.replaceChildren(content)
    if (copyOf) watch(i, copyOf)
  }

  function build(): void {
    generation++
    unwatchAll()
    io?.disconnect()
    io = undefined
    list.replaceChildren()
    buttons = []
    tabStop = 0
    result = controller.getResult()
    const pages = result?.pages ?? []
    const count = result?.thumbnails?.count ?? pages.length
    if (!result || count === 0) return

    const hz = zoomOf(controller.host)
    const reference = referenceSize(pages, hz)
    for (let i = 0; i < count; i++) {
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = 'odv-thumb'
      btn.dataset.odvPage = String(i + 1)
      btn.setAttribute('role', 'option')
      btn.setAttribute('aria-selected', 'false')
      btn.setAttribute('aria-setsize', String(count))
      btn.setAttribute('aria-posinset', String(i + 1))
      btn.tabIndex = -1
      btn.setAttribute('aria-label', label(i + 1))
      const frame = document.createElement('span')
      frame.className = 'odv-thumb-frame'
      frame.style.display = 'block'
      frame.style.width = `${width}px`
      const page = pages[i]
      const { width: w, height: h } = page ? naturalSize(page, reference, hz) : { width: 3, height: 4 }
      frame.style.aspectRatio = `${w} / ${h}`
      const text = document.createElement('span')
      text.className = 'odv-thumb-label'
      text.textContent = String(i + 1)
      btn.append(frame, text)
      btn.addEventListener('click', () => controller.goToPage(i + 1))
      list.appendChild(btn)
      buttons.push(btn)
    }
    markCurrent(controller.getPage())

    if (typeof IntersectionObserver === 'function') {
      io = new IntersectionObserver(
        (entries) => {
          for (const e of entries) {
            const i = Number((e.target as HTMLElement).dataset.odvPage) - 1
            if (e.isIntersecting) void render(i)
            else discard(i)
          }
        },
        { root: container, rootMargin: '200% 0px' },
      )
      buttons.forEach((b) => io!.observe(b))
    } else {
      buttons.forEach((_b, i) => void render(i))
    }
  }

  function setTabStop(i: number): void {
    if (!buttons[i]) return
    buttons[tabStop]?.setAttribute('tabindex', '-1')
    tabStop = i
    buttons[i]!.tabIndex = 0
  }

  function focusAt(i: number): void {
    const btn = buttons[i]
    if (!btn) return
    setTabStop(i)
    btn.focus()
    try {
      btn.scrollIntoView({ block: 'nearest' })
    } catch {
      /* ignore */
    }
  }

  function markCurrent(page: number): void {
    buttons.forEach((b, i) => {
      if (i + 1 === page) {
        b.setAttribute('aria-selected', 'true')
        try {
          b.scrollIntoView({ block: 'nearest' })
        } catch {
          /* ignore */
        }
      } else {
        b.setAttribute('aria-selected', 'false')
      }
    })
    // Keep the tab stop on the current page, but never pull it away from a thumbnail the user is moving through.
    if (!list.contains(document.activeElement)) setTabStop(Math.min(Math.max(page - 1, 0), buttons.length - 1))
  }

  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return
    const at = buttons.indexOf(e.target as HTMLButtonElement)
    if (at < 0) return
    let next: number
    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') next = Math.min(at + 1, buttons.length - 1)
    else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') next = Math.max(at - 1, 0)
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = buttons.length - 1
    else return
    e.preventDefault()
    e.stopPropagation()
    focusAt(next)
  }
  const onFocusIn = (e: FocusEvent): void => {
    const at = buttons.indexOf(e.target as HTMLButtonElement)
    if (at >= 0) setTabStop(at)
  }
  list.addEventListener('keydown', onKeyDown)
  list.addEventListener('focusin', onFocusIn)

  let lastResult = controller.getResult()
  let lastPage = controller.getPage()
  const unsubscribe = controller.subscribe((s) => {
    const r = controller.getResult()
    if (r !== lastResult) {
      lastResult = r
      build()
    }
    if (s.page !== lastPage) {
      lastPage = s.page
      markCurrent(s.page)
    }
  })

  build()

  return {
    refresh: build,
    focus() {
      focusAt(Math.min(Math.max(controller.getPage() - 1, 0), buttons.length - 1))
    },
    destroy() {
      unsubscribe()
      io?.disconnect()
      unwatchAll()
      generation++
      list.removeEventListener('keydown', onKeyDown)
      list.removeEventListener('focusin', onFocusIn)
      container.replaceChildren()
      container.classList.remove('odv-thumbs')
    },
  }
}
