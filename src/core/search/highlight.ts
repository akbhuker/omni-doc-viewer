/**
 * Highlighting for search matches. Uses the CSS Custom Highlight API when
 * available (no DOM mutation), otherwise wraps each single-text-node range in
 * a `<mark>`; `clear()` restores the DOM byte-for-byte.
 */
import { ensureStyles } from '../styles'

export interface HighlightTarget {
  /** Must start and end inside the same Text node. */
  range: Range
  active?: boolean
}

export interface Highlighter {
  readonly mode: 'css-highlight' | 'mark'
  set(targets: HighlightTarget[]): void
  clear(): void
}

/**
 * `Highlight.add` is quadratic in the set size in WebKit (20 000 ranges took 0.6 s, 150 000 would take
 * about 15 s), while `new Highlight(...ranges)` is fast there. Spreading 100 000+ arguments overflows the
 * call stack elsewhere, so ranges are painted in slices of this many, each in its own registry entry
 * (`odv-search`, `odv-search-more-1`, ...). The extra entries get the same colour from HIGHLIGHT_CSS.
 */
const SLICE = 20_000
/** Extra registry entries: together with the first one, about a million painted matches. */
const MORE_SLICES = 49
/** Per registry name: how many `-more-N` entries are currently set. */
const slicesUsed = new Map<string, number>()
const moreName = (name: string, k: number): string => `${name}-more-${k}`

export const HIGHLIGHT_CSS = `
::highlight(odv-search){background:var(--odv-highlight,rgba(255,213,0,.45))}
${Array.from({ length: MORE_SLICES }, (_, k) => `::highlight(${moreName('odv-search', k + 1)})`).join(',')}{background:var(--odv-highlight,rgba(255,213,0,.45))}
::highlight(odv-search-active){background:var(--odv-highlight-active,rgba(255,120,0,.65))}
mark.odv-hl{background:var(--odv-highlight,rgba(255,213,0,.45));color:inherit;padding:0;border-radius:2px}
mark.odv-hl-active{background:var(--odv-highlight-active,rgba(255,120,0,.65))}
.textLayer mark.odv-hl{color:transparent}
`

export function injectHighlightStyles(): void {
  ensureStyles('odv-search-styles', HIGHLIGHT_CSS)
}

function supportsCssHighlights(): boolean {
  return (
    typeof CSS !== 'undefined' &&
    typeof (globalThis as any).Highlight === 'function' &&
    typeof (CSS as any).highlights?.set === 'function'
  )
}

export function createHighlighter(name = 'odv-search'): Highlighter {
  injectHighlightStyles()
  if (supportsCssHighlights()) {
    const registry = (CSS as any).highlights
    const HighlightCtor = (globalThis as any).Highlight
    // Shared by every highlighter of the same name: they replace one another's entries, as before slicing.
    const drop = (): void => {
      registry.delete(name)
      for (let k = 1; k <= (slicesUsed.get(name) ?? 0); k++) registry.delete(moreName(name, k))
      slicesUsed.delete(name)
      registry.delete(`${name}-active`)
    }
    return {
      mode: 'css-highlight',
      set(targets) {
        drop()
        const all = targets.map((t) => t.range)
        const active = targets.filter((t) => t.active).map((t) => t.range)
        // Slices, never one spread of everything (stack overflow) nor `add` in a loop (quadratic in WebKit).
        for (let k = 0; k <= MORE_SLICES && k * SLICE < all.length; k++) {
          registry.set(k === 0 ? name : moreName(name, k), new HighlightCtor(...all.slice(k * SLICE, (k + 1) * SLICE)))
          if (k > 0) slicesUsed.set(name, k)
        }
        if (active.length) registry.set(`${name}-active`, new HighlightCtor(...active))
      },
      clear: drop,
    }
  }

  const marks: HTMLElement[] = []
  const wrap = (t: HighlightTarget): void => {
    const node = t.range.startContainer
    if (node.nodeType !== Node.TEXT_NODE || node !== t.range.endContainer) return
    const text = node as Text
    const start = t.range.startOffset
    const end = t.range.endOffset
    if (end <= start) return
    const mid = start > 0 ? text.splitText(start) : text
    if (end - start < mid.data.length) mid.splitText(end - start)
    const mark = document.createElement('mark')
    mark.className = t.active ? 'odv-hl odv-hl-active' : 'odv-hl'
    mid.replaceWith(mark)
    mark.appendChild(mid)
    marks.push(mark)
  }
  return {
    mode: 'mark',
    set(targets) {
      this.clear()
      // Wrap from the end of the document backwards so earlier offsets stay valid.
      const ordered = [...targets].sort((a, b) => {
        const c = a.range.compareBoundaryPoints(Range.START_TO_START, b.range)
        return -c
      })
      for (const t of ordered) wrap(t)
    },
    clear() {
      const parents = new Set<Node>()
      for (const mark of marks.splice(0)) {
        const parent = mark.parentNode
        if (!parent) continue
        mark.replaceWith(...Array.from(mark.childNodes))
        parents.add(parent)
      }
      for (const p of parents) p.normalize()
    },
  }
}
