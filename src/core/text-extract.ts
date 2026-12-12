/**
 * Plain-text extraction helpers shared by the renderers' `getText()` and the
 * viewer controller's DOM fallback. DOM-free where possible; `domText` only
 * needs `Node` objects, so it also works on an inert `DOMParser` document.
 */

/** Pages (or sheets) joined by a blank line. */
export function joinPages(parts: string[]): string {
  return parts.join('\n\n')
}

/** One TSV field: tabs and line breaks would corrupt the grid, so they become spaces. */
function tsvCell(value: unknown): string {
  return String(value ?? '').replace(/[\t\r\n]+/g, ' ')
}

/** Rows to tab-separated text; short rows are padded to `colCount` columns. */
export function rowsToTsv(rows: ArrayLike<ArrayLike<unknown>>, colCount = 0): string {
  const lines: string[] = []
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r]!
    const cells: string[] = []
    const n = Math.max(row.length, colCount)
    for (let c = 0; c < n; c++) cells.push(tsvCell(row[c]))
    lines.push(cells.join('\t'))
  }
  return lines.join('\n')
}

// --- DOM walk ----------------------------------------------------------------

const BLOCK = new Set(
  (
    'ADDRESS ARTICLE ASIDE BLOCKQUOTE BODY CAPTION DD DETAILS DIALOG DIV DL DT FIELDSET FIGCAPTION FIGURE FOOTER FORM ' +
    'H1 H2 H3 H4 H5 H6 HEADER HGROUP HR LI MAIN NAV OL P PRE SECTION SUMMARY TABLE TBODY TFOOT THEAD TR UL'
  ).split(' '),
)
const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'HEAD', 'TITLE', 'META', 'LINK'])

/**
 * The text of `root` the way a reader sees it: newlines at block boundaries
 * and `<br>`, table cells separated by tabs, runs of whitespace collapsed
 * (except in `<pre>`). Unlike `innerText` it needs no layout, so it works for
 * `display:none` pages and detached trees. Descendants that are `hidden` or
 * inline `display:none`, and the viewer's own overlays, are left out.
 */
export function domText(root: Node): string {
  const out: string[] = []
  let atLineStart = true

  const push = (s: string): void => {
    if (!s) return
    out.push(s)
    atLineStart = s.endsWith('\n')
  }
  const newline = (): void => {
    if (!atLineStart) push('\n')
  }

  const walk = (node: Node, pre: boolean, isRoot: boolean): void => {
    if (node.nodeType === 3) {
      let t = (node as Text).data
      if (!pre) {
        t = t.replace(/[ \t\r\n\f]+/g, ' ')
        if (atLineStart || out[out.length - 1]?.endsWith(' ') || out[out.length - 1]?.endsWith('\t')) t = t.replace(/^ /, '')
      }
      push(t)
      return
    }
    if (node.nodeType !== 1 && node.nodeType !== 9 && node.nodeType !== 11) return
    const el = node as Element
    const tag = node.nodeType === 1 ? el.tagName.toUpperCase() : ''
    if (node.nodeType === 1) {
      if (SKIP.has(tag)) return
      if (!isRoot) {
        if (el.hasAttribute('hidden') || el.hasAttribute('data-odv-watermark')) return
        const display = (el as HTMLElement).style?.display
        if (display === 'none') return
      }
      if (tag === 'BR') {
        push('\n')
        return
      }
    }
    const block = BLOCK.has(tag)
    const keepWs = pre || tag === 'PRE' || /^pre/.test((el as HTMLElement).style?.whiteSpace ?? '')
    if (block) newline()
    for (let c = node.firstChild; c; c = c.nextSibling) walk(c, keepWs, false)
    if (tag === 'TD' || tag === 'TH') {
      const next = el.nextElementSibling
      if (next && (next.tagName === 'TD' || next.tagName === 'TH')) push('\t')
    }
    if (block) newline()
  }

  walk(root, false, true)
  return out
    .join('')
    .split('\n')
    .map((l) => l.replace(/[ ]+$/, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/^\n+|\n+$/g, '')
}

// --- PDF ---------------------------------------------------------------------

/** The slice of a pdf.js text item this module reads. */
export interface PdfTextItem {
  str?: string
  hasEOL?: boolean
  width?: number
  height?: number
  transform?: number[]
}

/**
 * Text of one PDF page from pdf.js `getTextContent().items`: a newline where
 * the producer marked a line end or the baseline moved, a space where two
 * items on a line are visibly apart.
 */
export function pdfItemsText(items: PdfTextItem[]): string {
  let out = ''
  let prev: { x2: number; y: number; h: number } | undefined
  for (const it of items) {
    if (typeof it.str !== 'string') continue // marked-content markers
    const t = it.transform
    const x = t?.[4] ?? 0
    const y = t?.[5] ?? 0
    const h = Math.max(it.height || Math.abs(t?.[3] ?? 0) || 0, 1)
    if (prev && it.str !== '') {
      const lineH = Math.max(prev.h, h)
      if (Math.abs(y - prev.y) > lineH * 0.5) {
        if (out && !out.endsWith('\n')) out += '\n'
      } else if (x - prev.x2 > lineH * 0.15 && out && !/\s$/.test(out) && !/^\s/.test(it.str)) {
        out += ' '
      }
    }
    out += it.str
    if (it.str !== '') prev = { x2: x + (it.width ?? 0), y, h }
    if (it.hasEOL && out && !out.endsWith('\n')) out += '\n'
  }
  return out
    .split('\n')
    .map((l) => l.replace(/[ \t]+$/, ''))
    .join('\n')
    .replace(/\n+$/, '')
}
