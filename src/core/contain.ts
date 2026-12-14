/**
 * Keep a document inside the area the viewer gives it.
 *
 * Some formats let the file bring its own positioning: Markdown keeps `style=""` attributes, and the
 * Word / PowerPoint engines write absolutely positioned markup (a crafted file can also add `position`
 * rules to the generated stylesheet). Left alone, `position: fixed; top: 0; left: 0; width: 100vw;
 * height: 100vh; z-index: 2147483647` paints over, and takes the clicks of, whatever the embedding
 * application shows around the viewer: a fake dialog or login form drawn by a file.
 *
 * `contain: paint` is the boundary. On an element it (a) makes that element the containing block of
 * every absolutely AND fixed positioned descendant, so they are laid out against it instead of the
 * window, (b) clips what they paint, and what they can be clicked on, to its box, and (c) creates a
 * stacking context, so a huge `z-index` stays inside. Nothing in the document's markup is changed.
 *
 * `transform: translate(0, 0)` is written next to it. It changes nothing on screen, and is a second way
 * to become the containing block of fixed descendants, which WebKit needs: with `contain: paint` alone
 * it lays a fixed box out against the boundary, but does not apply the clip of the viewer's scroll area
 * (an ancestor of the boundary) to it, so on a document taller than that area the box painted, and took
 * clicks, below the scroll area. With a transform it does (checked in WebKit, Firefox and Chromium).
 *
 * It is written inline with `!important` through the CSSOM (`el.style`), like the watermark: no
 * stylesheet rule of the document can undo an inline `!important`, and a strict CSP allows CSSOM
 * writes without a nonce. Only elements the viewer itself creates are confined, never the document's.
 */

/** Marks a confined element, so the print copy (see {@link releaseConfinement}) can find it. */
export const CONFINED_ATTR = 'data-odv-confined'

export interface ConfineOptions {
  /**
   * The element is a block that holds fixed-size pages, such as Word pages or slides, which can be
   * wider than the viewer (zoom). Clipping at the viewer's width would make the overflow unreachable,
   * so the element is made as wide as its widest page (`max-content`, at least the viewer's width,
   * and, while the viewer fits pages to its width, at most that). The viewer's own scroll area then
   * scrolls exactly as before.
   */
  fitPages?: boolean
  /**
   * The element is a column of flowing content whose own content may be wider than the column (a wide
   * raw-HTML block or image): let it scroll sideways inside the column instead of being cut off. (Tables
   * and code blocks already scroll by themselves.) Vertically it is as tall as its content.
   */
  scrollX?: boolean
}

/** The properties {@link confine} may set, in the order they are written. */
const PROPS = ['contain', 'transform', 'overflow-x', 'overflow-y', 'width', 'min-width', 'max-width'] as const

/** Make `el` the boundary for its descendants' painting, positioning and hit testing. See the file header. */
export function confine(el: HTMLElement, opts: ConfineOptions = {}): void {
  const set = (prop: (typeof PROPS)[number], value: string): void => el.style.setProperty(prop, value, 'important')
  set('contain', 'paint')
  set('transform', 'translate(0, 0)')
  if (opts.scrollX) {
    set('overflow-x', 'auto')
    // `auto` on one axis turns `visible` on the other into `auto` too; `hidden` keeps a stray tall box (an
    // absolutely positioned one far below) from adding a scrollbar to a column that is as tall as its content.
    set('overflow-y', 'hidden')
  }
  if (opts.fitPages) {
    set('width', 'max-content')
    set('min-width', '100%')
    // The viewer lifts this cap while it paginates (`--odv-page-max-width: none`), so zoomed pages can outgrow it.
    set('max-width', 'var(--odv-page-max-width, 100%)')
  }
  el.setAttribute(CONFINED_ATTR, '')
}

/**
 * Undo {@link confine} on a COPY of the document. The print frame is a separate, hidden, zero-sized
 * document: nothing in it can reach the embedding page, and a paint-containing / scrolling box that
 * spans many sheets is not something every engine paginates reliably.
 */
export function releaseConfinement(root: ParentNode): void {
  root.querySelectorAll<HTMLElement>(`[${CONFINED_ATTR}]`).forEach((el) => {
    for (const prop of PROPS) el.style.removeProperty(prop)
    el.removeAttribute(CONFINED_ATTR)
    if (!el.getAttribute('style')) el.removeAttribute('style')
  })
}
