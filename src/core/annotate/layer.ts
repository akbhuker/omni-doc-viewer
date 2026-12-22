import { ensureStyles } from '../styles'
import type { RenderMessages } from '../messages'
import { rectToFractions, type PageSize, type Rotation } from './model'
import type { Annotation } from './types'

/**
 * The drawing of annotations over one page.
 *
 * One `div.odv-annot-layer` per rendered page, a sibling above the text layer. It is made of percentages of the
 * page box, so it follows zoom (CSS zoom and re-rasterizing) without being touched, and is rebuilt only when the
 * page is rendered again or the list changes.
 *
 *  - The highlight fills are in one group with `mix-blend-mode: multiply`, so the text underneath stays as dark
 *    as it was and the search highlights (drawn in the text layer below) show through in a mixed colour.
 *  - Nothing in the layer takes pointer events except the small marker buttons of commented highlights and
 *    notes, so selecting text across a highlight works as before. A click on highlighted text is picked up by
 *    the manager, which hit-tests the page.
 *  - Every highlight has a button too (invisible until focused unless it has a comment), so the keyboard
 *    reaches all of them.
 *  - The layer is not a stacking context (no `z-index`, `opacity` or `contain` on it), which is what lets
 *    the multiply blend reach the page canvas. The watermark is `z-index: 2147483647`, last in the page.
 *
 * Only `textContent`, attributes and CSSOM styles are used: comment text and author names are never HTML.
 */

export const ANNOT_LAYER_CLASS = 'odv-annot-layer'
export const ANNOT_ID_ATTR = 'data-odv-annot-id'

export const ANNOTATE_CSS = `
.${ANNOT_LAYER_CLASS}{position:absolute;inset:0;pointer-events:none;-webkit-user-select:none;user-select:none}
.odv-annot-fills{position:absolute;inset:0;z-index:2;mix-blend-mode:multiply;opacity:.5;pointer-events:none}
.odv-annot-rect{position:absolute;border-radius:2px;pointer-events:none}
.odv-annot-rect.odv-annot-focus{outline:2px solid var(--odv-accent,#3b82f6);outline-offset:1px}
.odv-annot-badge,.odv-annot-note{position:absolute;z-index:3;box-sizing:border-box;width:18px;height:18px;margin:0;padding:2px;
  border:1px solid rgba(0,0,0,.4);border-radius:50% 50% 50% 2px;color:#1d1d1f;cursor:pointer;pointer-events:none;
  transform:translate(-50%,-50%);display:flex;align-items:center;justify-content:center;font:inherit;line-height:1}
.odv-annot-badge{opacity:0}
.odv-annot-badge.odv-annot-has-comment{opacity:1;pointer-events:auto}
.odv-annot-note{pointer-events:auto;width:22px;height:22px;border-radius:50% 50% 50% 2px}
.odv-annot-badge:focus-visible,.odv-annot-note:focus-visible{opacity:1;outline:2px solid var(--odv-accent,#3b82f6);outline-offset:2px}
.odv-annot-badge svg,.odv-annot-note svg{width:100%;height:100%;display:block;pointer-events:none}
.odv-annot-tool-note .odv-pdf-page,.odv-annot-tool-note .odv-pdf-page .textLayer :is(span,br){cursor:crosshair!important}
.odv-annot-menu,.odv-annot-pop{position:fixed;z-index:2147483000;box-sizing:border-box;font:13px/1.4 var(--odv-font,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif);
  color:var(--odv-fg,#1d1d1f);background:var(--odv-surface,#fff);border:1px solid var(--odv-border,#d8d8de);border-radius:8px;
  box-shadow:0 4px 18px rgba(0,0,0,.22)}
.odv-annot-menu{display:flex;gap:2px;padding:3px}
.odv-annot-menu button,.odv-annot-pop button{font:inherit;color:inherit;background:transparent;border:1px solid transparent;border-radius:6px;padding:4px 10px;cursor:pointer}
.odv-annot-menu button:hover,.odv-annot-pop button:hover{background:var(--odv-toolbar-hover,#f1f1f3)}
.odv-annot-menu button:focus-visible,.odv-annot-pop button:focus-visible,.odv-annot-pop textarea:focus-visible{outline:2px solid var(--odv-accent,#3b82f6);outline-offset:1px}
.odv-annot-pop{width:min(320px,calc(100vw - 16px));padding:10px;display:flex;flex-direction:column;gap:8px}
.odv-annot-pop-meta{display:flex;gap:8px;justify-content:space-between;color:var(--odv-fg-muted,#6b6b73);font-size:12px}
.odv-annot-pop-quote{margin:0;padding:2px 8px;border-left:3px solid var(--odv-border,#d8d8de);color:var(--odv-fg-muted,#6b6b73);font-style:italic;max-height:4.5em;overflow:hidden}
.odv-annot-pop-comment{margin:0;white-space:pre-wrap;overflow-wrap:anywhere;max-height:12em;overflow:auto}
.odv-annot-pop-comment.odv-annot-empty{color:var(--odv-fg-muted,#6b6b73)}
.odv-annot-pop label{font-weight:600}
.odv-annot-pop textarea{box-sizing:border-box;width:100%;min-height:5.5em;resize:vertical;font:inherit;color:inherit;background:var(--odv-input-bg,#fff);
  border:1px solid var(--odv-input-border,#c8c8d0);border-radius:6px;padding:6px}
.odv-annot-pop-actions{display:flex;gap:6px;justify-content:flex-end;flex-wrap:wrap}
.odv-annot-pop-actions .odv-annot-primary{background:var(--odv-accent,#3b82f6);color:#fff}
.odv-annot-pop-actions .odv-annot-primary:hover{background:var(--odv-accent,#3b82f6);filter:brightness(1.1)}
`

export function injectAnnotateStyles(): void {
  ensureStyles('odv-annotate-styles', ANNOTATE_CSS)
}

const SVG_NS = 'http://www.w3.org/2000/svg'

/** A small speech-bubble icon (built from DOM nodes, so no markup is ever parsed). */
function bubbleIcon(): SVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('viewBox', '0 0 16 16')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('focusable', 'false')
  const path = document.createElementNS(SVG_NS, 'path')
  path.setAttribute('d', 'M2 2.5h12v8H8.5L5 13.5v-3H2z')
  path.setAttribute('fill', 'none')
  path.setAttribute('stroke', 'currentColor')
  path.setAttribute('stroke-width', '1.5')
  path.setAttribute('stroke-linejoin', 'round')
  svg.appendChild(path)
  return svg
}

export interface LayerContext {
  size: PageSize
  rotation: Rotation
  messages: RenderMessages
  /** The user clicked (or pressed Enter on) the marker of an annotation. */
  open(id: string, trigger: HTMLElement): void
}

const pct = (v: number): string => `${+(v * 100).toFixed(4)}%`

/** An empty layer element for a page. */
export function createLayerElement(page: number): HTMLElement {
  injectAnnotateStyles()
  const layer = document.createElement('div')
  layer.className = ANNOT_LAYER_CLASS
  layer.dataset.odvAnnotPage = String(page)
  return layer
}

/** (Re)draw `annotations` into `layer`, replacing what was there. */
export function fillLayer(layer: HTMLElement, annotations: readonly Annotation[], ctx: LayerContext): void {
  const fills = document.createElement('div')
  fills.className = 'odv-annot-fills'
  fills.setAttribute('aria-hidden', 'true')
  const markers: HTMLElement[] = []
  for (const a of annotations) {
    const rectEls: HTMLElement[] = []
    if (a.type === 'highlight') {
      for (const r of a.rects) {
        const f = rectToFractions(r, ctx.size, ctx.rotation)
        const el = document.createElement('div')
        el.className = 'odv-annot-rect'
        el.style.left = pct(f.x)
        el.style.top = pct(f.y)
        el.style.width = pct(f.w)
        el.style.height = pct(f.h)
        el.style.backgroundColor = a.color
        fills.appendChild(el)
        rectEls.push(el)
      }
    }
    const first = rectToFractions(a.rects[0]!, ctx.size, ctx.rotation)
    const button = document.createElement('button')
    button.type = 'button'
    button.setAttribute(ANNOT_ID_ATTR, a.id)
    button.setAttribute('aria-haspopup', 'dialog')
    button.className = a.type === 'note' ? 'odv-annot-note' : `odv-annot-badge${a.comment ? ' odv-annot-has-comment' : ''}`
    button.setAttribute(
      'aria-label',
      a.type === 'note' ? ctx.messages.annotateNoteLabel(a.comment) : ctx.messages.annotateHighlightLabel(a.quote, !!a.comment),
    )
    button.style.left = pct(a.type === 'note' ? first.x : first.x + first.w)
    button.style.top = pct(first.y)
    button.style.backgroundColor = a.color
    button.appendChild(bubbleIcon())
    button.addEventListener('click', (e) => {
      e.stopPropagation()
      ctx.open(a.id, button)
    })
    if (rectEls.length) {
      button.addEventListener('focus', () => rectEls.forEach((el) => el.classList.add('odv-annot-focus')))
      button.addEventListener('blur', () => rectEls.forEach((el) => el.classList.remove('odv-annot-focus')))
    }
    markers.push(button)
  }
  layer.replaceChildren(fills, ...markers)
}
