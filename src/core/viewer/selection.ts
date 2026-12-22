import type { DocumentSelection, Rotation, SelectionRect } from './types'

const DEBOUNCE_MS = 100
const MERGE_TOLERANCE = 0.5

export interface SelectionContext {
  host: HTMLElement
  /** Page elements (empty for page-less formats: the host is then the one page box). */
  pages: () => HTMLElement[]
  /** Page to report when the selection is not inside one of `pages` (spreadsheet sheet, single-flow formats). */
  currentPage: () => number
  /**
   * View rotation applied natively by the renderer; rects are reported in the unrotated page. Given the page
   * (1-based) when the rects are on a page box, for a renderer that turns pages by different amounts.
   */
  rotation: (page?: number) => Rotation
}

/** Client rects of the text a range covers (text boxes only, not the element boxes Range.getClientRects adds). */
function textRects(range: Range): DOMRect[] {
  const out: DOMRect[] = []
  const add = (r: Range): void => {
    for (const rect of Array.from(r.getClientRects())) if (rect.width > 0 && rect.height > 0) out.push(rect)
  }
  const root = range.commonAncestorContainer
  if (root.nodeType === 3) {
    add(range)
    return out
  }
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const piece = document.createRange()
  for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
    if (!range.intersectsNode(n) || !n.data.trim()) continue
    piece.selectNodeContents(n)
    if (n === range.startContainer) piece.setStart(n, range.startOffset)
    if (n === range.endContainer) piece.setEnd(n, range.endOffset)
    add(piece)
  }
  return out
}

/** Map a rect of the displayed (rotated) page back onto the unrotated page. */
function unrotate(r: { x: number; y: number; width: number; height: number }, rotation: Rotation) {
  const { x, y, width: w, height: h } = r
  switch (rotation) {
    case 90:
      return { x: y, y: 1 - (x + w), width: h, height: w }
    case 180:
      return { x: 1 - (x + w), y: 1 - (y + h), width: w, height: h }
    case 270:
      return { x: 1 - (y + h), y: x, width: h, height: w }
    default:
      return r
  }
}

/** Merge rects of one page that sit on the same line and touch (a PDF line is many spans). */
function mergeLines(rects: SelectionRect[]): SelectionRect[] {
  const merged: SelectionRect[] = []
  rects: for (const r of rects) {
    // Lines arrive top to bottom, so a line-mate is among the last few.
    for (let i = merged.length - 1; i >= Math.max(0, merged.length - 8); i--) {
      const prev = merged[i]!
      if (prev.page !== r.page) continue
      const overlap = Math.min(prev.y + prev.height, r.y + r.height) - Math.max(prev.y, r.y)
      if (overlap <= Math.min(prev.height, r.height) * MERGE_TOLERANCE) continue
      const gap = Math.max(prev.x, r.x) - Math.min(prev.x + prev.width, r.x + r.width)
      if (gap > Math.max(prev.height, r.height) * MERGE_TOLERANCE) continue
      const x = Math.min(prev.x, r.x)
      const y = Math.min(prev.y, r.y)
      prev.width = Math.max(prev.x + prev.width, r.x + r.width) - x
      prev.height = Math.max(prev.y + prev.height, r.y + r.height) - y
      prev.x = x
      prev.y = y
      continue rects
    }
    merged.push({ ...r })
  }
  return merged
}

/** The current user selection if it lies inside the document host, else null. */
export function readSelection(ctx: SelectionContext): DocumentSelection | null {
  const sel = typeof document !== 'undefined' ? document.getSelection() : null
  if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return null
  const range = sel.getRangeAt(0)
  const { host } = ctx
  if (!host.contains(range.startContainer) || !host.contains(range.endContainer)) return null
  const text = sel.toString()
  if (!text.trim()) return null

  const pageEls = ctx.pages()
  const boxes = pageEls.length ? pageEls : [host]
  const boxRects = boxes.map((b) => b.getBoundingClientRect())

  const rects: SelectionRect[] = []
  const raw = textRects(range).sort((a, b) => a.top - b.top || a.left - b.left)
  for (const r of raw) {
    const cx = r.left + r.width / 2
    const cy = r.top + r.height / 2
    const i = boxRects.findIndex((b) => b.width > 0 && b.height > 0 && cx >= b.left && cx <= b.right && cy >= b.top && cy <= b.bottom)
    if (i < 0) continue
    const b = boxRects[i]!
    const clamp = (v: number) => Math.min(1, Math.max(0, v))
    const x = clamp((r.left - b.left) / b.width)
    const y = clamp((r.top - b.top) / b.height)
    const w = Math.min(1 - x, r.width / b.width)
    const h = Math.min(1 - y, r.height / b.height)
    const page = pageEls.length ? i + 1 : ctx.currentPage()
    rects.push({ page, ...unrotate({ x, y, width: w, height: h }, ctx.rotation(pageEls.length ? page : undefined)) })
  }

  const startBox = boxes.findIndex((b) => b.contains(range.startContainer))
  const page = pageEls.length && startBox >= 0 ? startBox + 1 : (rects[0]?.page ?? ctx.currentPage())
  return { text, page, rects: mergeLines(rects), range: range.cloneRange() }
}

function sameSelection(a: DocumentSelection | null, b: DocumentSelection | null): boolean {
  if (!a || !b) return a === b
  return (
    a.text === b.text &&
    a.page === b.page &&
    a.range.startContainer === b.range.startContainer &&
    a.range.startOffset === b.range.startOffset &&
    a.range.endContainer === b.range.endContainer &&
    a.range.endOffset === b.range.endOffset
  )
}

/**
 * Report selection changes inside `ctx.host` (debounced). Returns a disposer
 * that removes the listener and cancels a pending report.
 */
export function trackSelection(
  ctx: SelectionContext,
  onChange: (selection: DocumentSelection | null) => void,
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  let last: DocumentSelection | null = null
  const flush = (): void => {
    timer = undefined
    const next = readSelection(ctx)
    if (sameSelection(last, next)) return
    last = next
    onChange(next)
  }
  const onSelectionChange = (): void => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(flush, DEBOUNCE_MS)
  }
  document.addEventListener('selectionchange', onSelectionChange)
  return () => {
    document.removeEventListener('selectionchange', onSelectionChange)
    if (timer) clearTimeout(timer)
    timer = undefined
  }
}
