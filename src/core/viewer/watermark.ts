import { ensureStyles } from '../styles'
import type { WatermarkOptions } from '../types'

/**
 * Watermark overlays. The text is never put in the DOM: each overlay paints a
 * small SVG tile (text escaped, then percent-encoded into a data URL) as a
 * repeating CSS background. So it cannot be selected, searched or extracted,
 * costs one element per page however large the page is, and scales with the
 * page for free. Everything is applied through CSSOM (`el.style`), which strict
 * CSP `style-src` policies allow without a nonce.
 *
 * A watermark is a visual deterrent: the downloaded file is the original. It is
 * hardened against the DOCUMENT being viewed (a file's CSS must not be able to
 * hide, move or paint over it), not against the page that embeds the viewer:
 *
 *  - The overlay is an `<img>` (a replaced element: `::before` / `::after` are never
 *    generated for it, and the tile is its `background-image`), and every property is
 *    set inline with `!important` after `all: initial`. An inline `!important` beats
 *    any author rule, `!important` ones, `@layer`s and animations included, and the
 *    reset means a property nobody thought of cannot be inherited or set by a rule.
 *  - It has the top `z-index` and is kept the LAST child of its page, so it wins every
 *    tie with the document's own positioned elements; the page is made a stacking
 *    context (`isolation: isolate`), so that z-index stays inside the page.
 *  - The `::before` / `::after` of the page and of everything above it up to the viewer's
 *    host are switched off by {@link WATERMARK_CSS} (a pseudo-element is the last child of
 *    its element, so with the same `z-index` it would paint over the overlay). The rule is in
 *    an `@layer`: an important rule in a layer beats every unlayered important one, however
 *    specific. The renderers that keep a document's CSS scope it to the document and drop
 *    `@layer` blocks (see `office-sanitize`), and Markdown drops `<style>` altogether.
 *  - A MutationObserver puts the overlay back (style, attributes, position in the
 *    page) if anything changes it.
 */

export type WatermarkInput = string | WatermarkOptions

export interface ResolvedWatermark {
  text: string
  opacity: number
  color: string
  fontSize: number
  rotation: number
  gap: number
}

const DEFAULTS = { opacity: 0.15, color: '#000000', fontSize: 24, rotation: -30, gap: 100 }
const FONT = 'Arial, Helvetica, sans-serif'
const MAX_TEXT = 200

/**
 * Static rules (also copied into the print frame by `getInjectedCss`). The overlay itself is styled
 * inline, see {@link styleLayer}; this only keeps a page's own pseudo-elements from being painted over it.
 */
export const WATERMARK_CSS = `
@layer odv-watermark{[data-odv-watermark-host]::before,[data-odv-watermark-host]::after{content:none!important;display:none!important}}
`

const TOP_Z = '2147483647'
/** A transparent 1x1 image: the overlay is an `<img>` so no pseudo-element can be generated for it. */
const BLANK =
  'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'

const finite = (n: unknown, fallback: number, min = -Infinity, max = Infinity): number =>
  typeof n === 'number' && Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback

/** Normalize user input; `null` when there is nothing to draw. */
export function resolveWatermark(input: WatermarkInput | null | undefined): ResolvedWatermark | null {
  if (input == null) return null
  const o: WatermarkOptions = typeof input === 'string' ? { text: input } : input
  const text = String(o.text ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_TEXT)
  if (!text) return null
  return {
    text,
    opacity: finite(o.opacity, DEFAULTS.opacity, 0, 1),
    color: typeof o.color === 'string' && o.color.trim() ? o.color.trim() : DEFAULTS.color,
    fontSize: finite(o.fontSize, DEFAULTS.fontSize, 1, 400),
    rotation: finite(o.rotation, DEFAULTS.rotation),
    gap: finite(o.gap, DEFAULTS.gap, 0, 2000),
  }
}

const XML_ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }
const xml = (s: string): string => s.replace(/[&<>"']/g, (c) => XML_ESC[c]!)

let measureCtx: CanvasRenderingContext2D | null | undefined
function textWidth(text: string, fontSize: number): number {
  try {
    if (measureCtx === undefined) measureCtx = document.createElement('canvas').getContext('2d')
    if (measureCtx) {
      measureCtx.font = `${fontSize}px ${FONT}`
      const w = measureCtx.measureText(text).width
      if (w > 0) return w
    }
  } catch {
    /* no canvas: estimate */
  }
  return text.length * fontSize * 0.6
}

export interface WatermarkTile {
  /** `data:image/svg+xml,…` (fully percent-encoded). */
  url: string
  /** Tile size in CSS px at 100% zoom. */
  width: number
  height: number
}

const tileCache = new Map<string, WatermarkTile>()

/** The repeating tile: the text, rotated, centred in a cell that also holds the gap. */
export function watermarkTile(w: ResolvedWatermark): WatermarkTile {
  const key = JSON.stringify(w)
  const hit = tileCache.get(key)
  if (hit) return hit
  const rad = (w.rotation * Math.PI) / 180
  const tw = textWidth(w.text, w.fontSize) + w.fontSize * 0.2
  const th = w.fontSize * 1.3
  const cos = Math.abs(Math.cos(rad))
  const sin = Math.abs(Math.sin(rad))
  const width = Math.ceil(tw * cos + th * sin + w.gap)
  const height = Math.ceil(tw * sin + th * cos + w.gap)
  const n = (v: number): string => String(+v.toFixed(3))
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
    `<text x="${n(width / 2)}" y="${n(height / 2)}" text-anchor="middle" dominant-baseline="central" ` +
    `transform="rotate(${n(w.rotation)} ${n(width / 2)} ${n(height / 2)})" font-family="${FONT}" ` +
    `font-size="${n(w.fontSize)}" fill="${xml(w.color)}" fill-opacity="${n(w.opacity)}">${xml(w.text)}</text></svg>`
  // encodeURIComponent leaves ! ' ( ) * alone; encode them too so the URL is safe in any CSS/HTML quoting.
  const url =
    'data:image/svg+xml,' +
    encodeURIComponent(svg).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase())
  const tile = { url, width, height }
  if (tileCache.size > 50) tileCache.clear()
  tileCache.set(key, tile)
  return tile
}

interface LayerState {
  wm: ResolvedWatermark
  scale: number
  fixed: boolean
  /** The inline style as written, to notice (and undo) a change. */
  css: string
}
const stateOf = new WeakMap<HTMLElement, LayerState>()

/**
 * Write every property that matters inline, `!important`, after `all: initial`.
 * Position, size, stacking, paint and inertness are all fixed here; see the file header for why.
 */
function styleLayer(el: HTMLElement, wm: ResolvedWatermark, scale: number, fixed: boolean): void {
  const tile = watermarkTile(wm)
  const s = el.style
  s.cssText = ''
  const set = (prop: string, value: string): void => s.setProperty(prop, value, 'important')
  set('all', 'initial')
  set('display', 'block')
  set('position', fixed ? 'fixed' : 'absolute')
  set('top', '0')
  set('right', '0')
  set('bottom', '0')
  set('left', '0')
  // A replaced element is not stretched by its insets: give it the size of its containing block.
  set('width', '100%')
  set('height', '100%')
  set('z-index', TOP_Z)
  set('zoom', '1')
  set('pointer-events', 'none')
  set('user-select', 'none')
  set('-webkit-user-select', 'none') // Safari has only the prefixed property
  // The print frame draws `*{print-color-adjust:exact}`, which the reset above would undo.
  set('print-color-adjust', 'exact')
  set('-webkit-print-color-adjust', 'exact')
  set('background-image', `url("${tile.url}")`)
  set('background-size', `${+(tile.width * scale).toFixed(2)}px ${+(tile.height * scale).toFixed(2)}px`)
  set('background-repeat', 'repeat')
  set('background-position', '0 0')
  stateOf.set(el, { wm, scale, fixed, css: el.getAttribute('style') ?? '' })
}

export interface WatermarkLayerOptions {
  /** `position: fixed` (a print-frame overlay that every printed sheet repeats) instead of `absolute`. */
  fixed?: boolean
  /** The document to create it in (the print frame's); default: this one. */
  doc?: Document
  /** Print-frame classes. */
  print?: boolean
}

/** A fresh overlay element for `wm`; `scale` is the page's size relative to 100% zoom. */
export function createWatermarkLayer(wm: ResolvedWatermark, scale = 1, opts: WatermarkLayerOptions = {}): HTMLElement {
  const doc = opts.doc ?? document
  if (!opts.doc) ensureStyles('odv-watermark-styles', WATERMARK_CSS)
  const el = doc.createElement('img')
  restoreLayer(el, opts)
  styleLayer(el, wm, scale, !!opts.fixed)
  return el
}

/** The attributes that make an element the overlay (everything but its style). */
function restoreLayer(el: HTMLElement, opts: WatermarkLayerOptions): void {
  el.setAttribute('class', opts.print ? `odv-watermark odv-watermark-print${opts.fixed ? ' odv-watermark-fixed' : ''}` : 'odv-watermark')
  el.setAttribute('data-odv-watermark', '')
  el.setAttribute('aria-hidden', 'true')
  el.setAttribute('alt', '')
  el.setAttribute('src', BLANK)
  el.setAttribute('draggable', 'false')
  el.removeAttribute('hidden')
  el.removeAttribute('srcset')
}

/** Whether the overlay still looks the way it was made. */
function isIntact(el: HTMLElement): boolean {
  const st = stateOf.get(el)
  return (
    !!st &&
    el.getAttribute('style') === st.css &&
    el.getAttribute('src') === BLANK &&
    el.hasAttribute('data-odv-watermark') &&
    el.getAttribute('aria-hidden') === 'true' &&
    !el.hasAttribute('hidden') &&
    !el.hasAttribute('srcset')
  )
}

/**
 * In a print frame, replace every overlay placeholder written into its markup (see
 * {@link WATERMARK_PRINT_HTML}) and every clone of a live overlay by a hardened one. It has to happen
 * here: an inline `style` attribute in the markup would be blocked by a strict CSP, styles set through
 * the CSSOM are not.
 */
export function hardenPrintWatermarks(doc: Document, wm: ResolvedWatermark, scale = 1): void {
  for (const el of Array.from(doc.querySelectorAll('[data-odv-watermark]'))) {
    const fixed = el.classList.contains('odv-watermark-fixed')
    const layer = createWatermarkLayer(wm, scale, { doc, fixed, print: true })
    el.replaceWith(layer)
    // The page is a stacking context of its own, and it and everything above it lose their pseudo-elements.
    layer.parentElement?.style.setProperty('isolation', 'isolate', 'important')
    for (let a = layer.parentElement; a; a = a.parentElement) a.setAttribute('data-odv-watermark-host', '')
  }
}

/** Markup for a print-frame overlay: a placeholder, replaced by {@link hardenPrintWatermarks}. */
export const WATERMARK_PRINT_HTML =
  '<div class="odv-watermark odv-watermark-print" data-odv-watermark aria-hidden="true"></div>'

/**
 * Print-frame overlay for flowing content (markdown, text, tables, ...) whose
 * "page" is the sheet: `position:fixed` is painted again on every printed sheet,
 * at the sheet's size. An absolute overlay as tall as the whole document would
 * have to be fragmented across hundreds of sheets, and drifts off them once the
 * margin is repeated at each page break.
 */
export const WATERMARK_FIXED_HTML =
  '<div class="odv-watermark odv-watermark-print odv-watermark-fixed" data-odv-watermark aria-hidden="true"></div>'

// --- Manager -----------------------------------------------------------------

export interface WatermarkManager {
  /** Change (or remove, with `undefined`) the watermark; applies to the current targets at once. */
  set(input: WatermarkInput | null | undefined): void
  /** Overlay these page elements (or `fallback` when there are none). Replaces previous targets. */
  attach(pages: HTMLElement[], fallback: HTMLElement): void
  /** Drop the overlays and forget the targets. */
  detach(): void
  /** Page size relative to 100% zoom (PDF native re-rasterization): keeps the text proportional. */
  setScale(scale: number): void
  resolved(): ResolvedWatermark | null
  destroy(): void
}

interface Target {
  el: HTMLElement
  layer?: HTMLElement
  /** What the page element had inline before we borrowed it (`undefined`: we did not touch the property). */
  saved: { position?: [string, string]; isolation?: [string, string] }
  /** The page and its ancestors up to the host, marked for {@link WATERMARK_CSS}. */
  marked?: Element[]
}

/** Elements that cannot hold children: overlay their parent instead. */
const VOID_PAGES = new Set(['IMG', 'CANVAS', 'VIDEO', 'AUDIO', 'IFRAME', 'SVG', 'OBJECT', 'EMBED'])

const inline = (el: HTMLElement, prop: string): [string, string] => [el.style.getPropertyValue(prop), el.style.getPropertyPriority(prop)]
/** `!important`, written only when it is not already so (a needless write is a mutation record). */
const forceInline = (el: HTMLElement, prop: string, value: string): void => {
  if (el.style.getPropertyValue(prop) !== value || el.style.getPropertyPriority(prop) !== 'important') el.style.setProperty(prop, value, 'important')
}
const putBack = (el: HTMLElement, prop: string, [value, priority]: [string, string]): void => {
  if (value) el.style.setProperty(prop, value, priority)
  else el.style.removeProperty(prop)
}

export function createWatermarkManager(initial?: WatermarkInput | null): WatermarkManager {
  let wm = resolveWatermark(initial)
  let scale = 1
  let targets: Target[] = []
  /** The viewer's host: the top of the chain of elements whose pseudo-elements are switched off. */
  let root: HTMLElement | undefined
  let observer: MutationObserver | undefined

  function isStatic(el: HTMLElement): boolean {
    const p = getComputedStyle(el).position
    return !p || p === 'static'
  }

  /** Make the page the overlay's containing block and stacking context, `!important` so a document rule cannot undo it. */
  function claim(t: Target): void {
    const { el } = t
    if (t.saved.position === undefined && isStatic(el)) t.saved.position = inline(el, 'position')
    if (t.saved.position !== undefined) forceInline(el, 'position', 'relative')
    if (t.saved.isolation === undefined) t.saved.isolation = inline(el, 'isolation')
    forceInline(el, 'isolation', 'isolate')
    if (!t.marked) {
      t.marked = [el]
      if (root?.contains(el)) for (let a = el.parentElement; a; a = a === root ? null : a.parentElement) t.marked.push(a)
    }
    for (const m of t.marked) if (!m.hasAttribute('data-odv-watermark-host')) m.setAttribute('data-odv-watermark-host', '')
  }

  function release(t: Target): void {
    if (t.saved.position) putBack(t.el, 'position', t.saved.position)
    if (t.saved.isolation) putBack(t.el, 'isolation', t.saved.isolation)
    t.saved = {}
    t.marked?.forEach((m) => m.removeAttribute('data-odv-watermark-host'))
    t.marked = undefined
  }

  /** Bring every target in line with the current watermark/scale. */
  function sync(): void {
    for (const t of targets) {
      if (!wm) {
        t.layer?.remove()
        t.layer = undefined
        release(t)
        continue
      }
      claim(t)
      if (!t.layer) t.layer = createWatermarkLayer(wm, scale)
      else {
        const cur = stateOf.get(t.layer)
        if (cur?.wm !== wm || cur.scale !== scale || !isIntact(t.layer)) {
          restoreLayer(t.layer, {})
          styleLayer(t.layer, wm, scale, false)
        }
      }
      // Renderers that rebuild a page (PDF virtualization) drop our child, and a document can add elements
      // after it: keep it there, and last, so that it wins every z-index tie.
      if (t.layer.parentNode !== t.el || t.layer.nextSibling) t.el.appendChild(t.layer)
    }
  }

  function observe(): void {
    observer?.disconnect()
    observer = undefined
    if (!wm || targets.length === 0 || typeof MutationObserver === 'undefined') return
    observer = new MutationObserver(sync)
    for (const t of targets) {
      observer.observe(t.el, { childList: true })
      if (t.layer) observer.observe(t.layer, { attributes: true })
    }
  }

  function clearTargets(): void {
    const keep = wm
    wm = null
    sync()
    wm = keep
    targets = []
  }

  return {
    set(input) {
      wm = resolveWatermark(input)
      sync()
      observe()
    },
    attach(pages, fallback) {
      clearTargets()
      const els = (pages.length ? pages : [fallback]).map((p) =>
        VOID_PAGES.has(p.tagName.toUpperCase()) ? (p.parentElement ?? fallback) : p,
      )
      root = fallback
      targets = [...new Set(els)].map((el) => ({ el, saved: {} }))
      sync()
      observe()
    },
    detach() {
      observer?.disconnect()
      observer = undefined
      clearTargets()
    },
    setScale(next) {
      if (!(next > 0) || next === scale) return
      scale = next
      sync()
    },
    resolved: () => wm,
    destroy() {
      observer?.disconnect()
      observer = undefined
      clearTargets()
    },
  }
}
