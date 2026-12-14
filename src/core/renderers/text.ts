import { type Renderer, type SearchProvider } from '../types'
import { createDomSearchProvider } from '../search/dom'
import { decodeText } from '../encoding'
import { ensureStyles } from '../styles'
import { installChunkCopy } from './chunk-copy'

export { decodeText }

/** Lines per `<pre>` block. */
const CHUNK_LINES = 1000
/** Height estimate of an unrendered chunk's line (13px * 1.6). */
const LINE_PX = 20.8

/**
 * One `<pre class="odv-text-chunk">` per {@link CHUNK_LINES} lines, each with
 * `content-visibility:auto`, so a 10 MB log lays out only what is on screen
 * instead of the whole document (~1.2 s as one `<pre>`). `auto` in
 * `contain-intrinsic-block-size` makes the browser remember a chunk's real
 * height once it has been shown; until then it is estimated from its line
 * count. Text still wraps. Print lifts the skipping so every chunk is printed.
 */
const TEXT_CSS = `
.odv-text{position:relative;margin:0;padding:16px 18px;color:var(--odv-fg,#1d1d1f);
  font:13px/1.6 ui-monospace,SFMono-Regular,Menlo,Consolas,"Liberation Mono",monospace;tab-size:4}
.odv-text-chunk{margin:0;font:inherit;white-space:pre-wrap;word-break:break-word;content-visibility:auto;
  contain-intrinsic-block-size:auto calc(var(--odv-text-n,${CHUNK_LINES}) * ${LINE_PX}px)}
.odv-text-anchor{position:absolute;margin:0;padding:0;border:0;pointer-events:none;visibility:hidden}
@media print{.odv-text-chunk{content-visibility:visible}}
`

/**
 * Split into chunks of about `CHUNK_LINES` lines. A chunk never ends on a blank
 * line (a trailing newline of a `<pre>` is not rendered, which would shift the
 * heights), so blank lines are carried into the chunk that has the next text.
 */
function chunkLines(lines: string[]): string[][] {
  const out: string[][] = []
  for (let i = 0; i < lines.length; ) {
    let end = Math.min(i + CHUNK_LINES, lines.length)
    while (end < lines.length && lines[end - 1] === '') end++
    out.push(lines.slice(i, end))
    i = end
  }
  return out
}

/**
 * Search over the chunked DOM. A match inside a chunk the browser is still
 * skipping has no geometry, so the matching chunk is rendered first, then an
 * anchor is placed over the match and returned for the viewer to scroll to
 * (scrolling to the match's parent would scroll to a whole 1000-line block).
 */
function chunkedSearch(root: HTMLElement): SearchProvider {
  const base = createDomSearchProvider({ root })
  let anchor: HTMLElement | undefined
  return {
    ...base,
    async select(i) {
      const res = await base.select(i)
      const range = res.element
      try {
        if (!range || range instanceof Element) return res
        const chunk = range.startContainer.parentElement?.closest<HTMLElement>('.odv-text-chunk')
        if (!chunk) return res
        chunk.style.contentVisibility = 'visible'
        const rect = range.getClientRects()[0] ?? range.getBoundingClientRect()
        const box = root.getBoundingClientRect()
        anchor ??= root.appendChild(document.createElement('span'))
        anchor.className = 'odv-text-anchor'
        anchor.setAttribute('aria-hidden', 'true')
        anchor.style.top = `${rect.top - box.top}px`
        anchor.style.left = `${rect.left - box.left}px`
        anchor.style.height = `${rect.height}px`
        anchor.style.width = `${Math.max(rect.width, 1)}px`
        return { ...res, element: anchor }
      } catch {
        return res
      }
    },
  }
}

/**
 * Render a plain-text document in `<pre>` blocks — selectable, copyable and
 * searchable, with soft wrapping so long lines don't force horizontal scroll.
 */
export const render: Renderer = async ({ container, bytes }) => {
  ensureStyles('odv-text-styles', TEXT_CSS)
  const source = decodeText(bytes).replace(/\r\n?/g, '\n')
  const lines = source.split('\n')
  // Like a <pre>, a final newline does not add an empty line.
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop()

  const root = document.createElement('div')
  root.className = 'odv-text'
  const frag = document.createDocumentFragment()
  for (const part of chunkLines(lines)) {
    const pre = document.createElement('pre')
    pre.className = 'odv-text-chunk'
    if (part.length !== CHUNK_LINES) pre.style.setProperty('--odv-text-n', String(part.length))
    pre.textContent = part.join('\n')
    frag.appendChild(pre)
  }
  root.appendChild(frag)
  container.appendChild(root)
  const stopCopy = installChunkCopy(root, '.odv-text-chunk')

  return {
    type: 'text',
    meta: { type: 'text' },
    search: chunkedSearch(root),
    // The decoded source (CRLF normalized), not the DOM.
    getText: async (page) => (page === undefined || page === 1 ? source : ''),
    destroy() {
      stopCopy()
      container.replaceChildren()
    },
  }
}
