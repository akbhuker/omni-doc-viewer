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
 * A watermark is a visual deterrent: the downloaded file is the original.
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

/** Static layer rules (also copied into the print frame by `getInjectedCss`). */
export const WATERMARK_CSS = `
.odv-watermark{position:absolute;top:0;right:0;bottom:0;left:0;overflow:hidden;z-index:10;
  pointer-events:none;user-select:none;-webkit-user-select:none;background-repeat:repeat;background-position:0 0}
`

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

const resolvedOf = new WeakMap<HTMLElement, { wm: ResolvedWatermark; scale: number }>()

function paint(el: HTMLElement, wm: ResolvedWatermark, scale: number): void {
  const tile = watermarkTile(wm)
  el.style.backgroundImage = `url("${tile.url}")`
  el.style.backgroundSize = `${+(tile.width * scale).toFixed(2)}px ${+(tile.height * scale).toFixed(2)}px`
  resolvedOf.set(el, { wm, scale })
}

/** A fresh overlay element for `wm`; `scale` is the page's size relative to 100% zoom. */
export function createWatermarkLayer(wm: ResolvedWatermark, scale = 1): HTMLElement {
  ensureStyles('odv-watermark-styles', WATERMARK_CSS)
  const el = document.createElement('div')
  el.className = 'odv-watermark'
  el.setAttribute('data-odv-watermark', '')
  el.setAttribute('aria-hidden', 'true')
  // Also inline, so the layer is inert even where the stylesheet does not reach (shadow roots).
  el.style.position = 'absolute'
  el.style.inset = '0'
  el.style.pointerEvents = 'none'
  el.style.userSelect = 'none'
  el.style.setProperty('-webkit-user-select', 'none') // Safari has only the prefixed property
  paint(el, wm, scale)
  return el
}

/** CSS for print-frame overlays: `<div class="odv-watermark odv-watermark-print">` (no inline styles needed). */
export function watermarkPrintCss(wm: ResolvedWatermark, scale = 1): string {
  const tile = watermarkTile(wm)
  return (
    `.odv-watermark-print{background-image:url("${tile.url}");` +
    `background-size:${+(tile.width * scale).toFixed(2)}px ${+(tile.height * scale).toFixed(2)}px}` +
    // A fixed box is repeated by the browser on every printed sheet (see WATERMARK_FIXED_HTML).
    `.odv-watermark-fixed{position:fixed}`
  )
}

/** Markup for a print-frame overlay (styled by {@link watermarkPrintCss}). */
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
  /** Inline `position` to restore, set when we made the element a positioned container. */
  restorePosition?: string
}

/** Elements that cannot hold children: overlay their parent instead. */
const VOID_PAGES = new Set(['IMG', 'CANVAS', 'VIDEO', 'AUDIO', 'IFRAME', 'SVG', 'OBJECT', 'EMBED'])

export function createWatermarkManager(initial?: WatermarkInput | null): WatermarkManager {
  let wm = resolveWatermark(initial)
  let scale = 1
  let targets: Target[] = []
  let observer: MutationObserver | undefined

  function isStatic(el: HTMLElement): boolean {
    const p = getComputedStyle(el).position
    return !p || p === 'static'
  }

  /** Bring every target in line with the current watermark/scale. */
  function sync(): void {
    for (const t of targets) {
      if (!wm) {
        t.layer?.remove()
        t.layer = undefined
        if (t.restorePosition !== undefined) t.el.style.position = t.restorePosition
        t.restorePosition = undefined
        continue
      }
      if (t.restorePosition === undefined && isStatic(t.el)) {
        t.restorePosition = t.el.style.position
        t.el.style.position = 'relative'
      }
      if (!t.layer) t.layer = createWatermarkLayer(wm, scale)
      else {
        const cur = resolvedOf.get(t.layer)
        if (cur?.wm !== wm || cur.scale !== scale) paint(t.layer, wm, scale)
      }
      // Renderers that rebuild a page (PDF virtualization) drop our child: put it back.
      if (t.layer.parentNode !== t.el) t.el.appendChild(t.layer)
    }
  }

  function observe(): void {
    observer?.disconnect()
    observer = undefined
    if (!wm || targets.length === 0 || typeof MutationObserver === 'undefined') return
    observer = new MutationObserver(sync)
    for (const t of targets) observer.observe(t.el, { childList: true })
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
      targets = [...new Set(els)].map((el) => ({ el }))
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
