import { type Renderer, type SearchProvider } from '../types'
import { decodeText } from './text'
import { ensureStyles } from '../styles'
import { createDomSearchProvider } from '../search/dom'
import { installChunkCopy } from './chunk-copy'
import { TOKEN_CSS, canHighlight, highlightHtml, languageFor, walkHighlighted, DEFAULT_MAX_HIGHLIGHT } from './code-highlight'

/** Lines per chunk. Each chunk is one box with `content-visibility:auto`. */
const CHUNK_LINES = 250
const TAB = 4

/**
 * Layout: `pre.odv-code` (the horizontal scroller) > `.odv-code-body` (as wide
 * as the longest line, so one scroll covers every chunk) > `.odv-code-chunk`
 * rows, each with a sticky `.odv-code-ln` gutter (ONE text node "1\n2\n3…") and
 * a `code.odv-code-text` column. Code never wraps, so both columns share the
 * same fixed line height and stay aligned. Off-screen chunks are skipped by
 * the browser (`content-visibility:auto`) with an exact intrinsic height.
 */
const CODE_CSS = `
.odv-code{--odv-code-lh:21px;margin:0;padding:16px 0;overflow:auto;color:var(--odv-fg,#1d1d1f);background:var(--odv-surface,#fff);
  font:13px/var(--odv-code-lh) ui-monospace,SFMono-Regular,Menlo,Consolas,"Liberation Mono",monospace;tab-size:${TAB}}
.odv-code-body{position:relative;width:max-content;
  min-width:max(100%,calc((var(--odv-code-digits,3) + var(--odv-code-cols,0)) * 1ch + 5.5ch + 17px))}
.odv-code-chunk{display:flex;content-visibility:auto;
  contain-intrinsic-block-size:calc(var(--odv-code-n,${CHUNK_LINES}) * var(--odv-code-lh))}
.odv-code-ln{position:sticky;left:0;z-index:1;flex:0 0 auto;box-sizing:content-box;
  min-width:calc(var(--odv-code-digits,3) * 1ch);padding:0 1ch 0 1.5ch;text-align:right;
  color:var(--odv-fg-muted,#9a9aa0);background:var(--odv-surface,#fff);border-right:1px solid var(--odv-border,#ececef);
  user-select:none;-webkit-user-select:none}
.odv-code-text{flex:1 0 auto;white-space:pre;padding:0 16px 0 1.5ch;font:inherit}
.odv-code-anchor{position:absolute;margin:0;padding:0;border:0;pointer-events:none;visibility:hidden}
@media print{.odv-code-chunk{content-visibility:visible}.odv-code{overflow:visible}}
`

/** Language tag from the filename extension (used as `data-language`). */
export function languageOf(filename: string | undefined, type: string): string {
  if (type === 'json') return 'json'
  const ext = (filename ?? '').split('.').pop()?.toLowerCase() ?? ''
  return ext || 'text'
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className?: string): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag)
  if (className) e.className = className
  return e
}

/** `<code>` columns for the plain-text path: one text node per chunk. */
function plainColumns(lines: string[]): HTMLElement[] {
  const out: HTMLElement[] = []
  for (let i = 0; i < lines.length; i += CHUNK_LINES) {
    const code = el('code', 'odv-code-text')
    code.textContent = lines.slice(i, i + CHUNK_LINES).join('\n')
    out.push(code)
  }
  return out
}

/**
 * `<code>` columns from highlight.js markup. Scopes can span newlines, so at a
 * chunk boundary the open spans are closed and re-opened in the next chunk.
 * Built with `createElement` / text nodes only.
 */
function highlightedColumns(html: string): HTMLElement[] {
  const out: HTMLElement[] = []
  const stack: string[] = []
  let cur!: Node
  let linesHere = 0
  const start = (): void => {
    const code = el('code', 'odv-code-text')
    out.push(code)
    cur = code
    for (const cls of stack) {
      const s = el('span', cls)
      cur.appendChild(s)
      cur = s
    }
    linesHere = 0
  }
  start()
  walkHighlighted(html, {
    open(cls) {
      stack.push(cls)
      const s = el('span', cls)
      cur.appendChild(s)
      cur = s
    },
    close() {
      stack.pop()
      cur = cur.parentNode!
    },
    text(t) {
      let pos = 0
      for (;;) {
        const nl = t.indexOf('\n', pos)
        if (nl < 0) {
          if (pos < t.length) cur.appendChild(document.createTextNode(pos ? t.slice(pos) : t))
          return
        }
        if (++linesHere === CHUNK_LINES) {
          if (nl > pos) cur.appendChild(document.createTextNode(t.slice(pos, nl)))
          start()
        } else {
          cur.appendChild(document.createTextNode(t.slice(pos, nl + 1)))
        }
        pos = nl + 1
      }
    },
  })
  return out
}

/** Widest line in columns (tab stops expanded, wide characters counted double). */
function maxColumns(lines: string[]): number {
  let max = 0
  for (const line of lines) {
    if (line.length <= max && line.indexOf('\t') < 0) continue
    let col = 0
    for (let i = 0; i < line.length; i++) {
      const c = line.charCodeAt(i)
      if (c === 9) col += TAB - (col % TAB)
      else col += c >= 0x1100 ? 2 : 1
    }
    if (col > max) max = col
  }
  return max
}

/** Column of the end of `text` once tabs are expanded (the part after its last newline). */
function columnAfter(text: string): number {
  let col = 0
  for (let i = text.lastIndexOf('\n') + 1; i < text.length; i++) {
    col += text.charCodeAt(i) === 9 ? TAB - (col % TAB) : 1
  }
  return col
}

/**
 * Search over the chunked DOM. Matches in `content-visibility:auto` chunks that
 * are still skipped cannot be centred reliably through their (skipped) text
 * node, and the surrounding `<code>` spans hundreds of lines, so `select`
 * returns an anchor placed at the match's exact line and column instead.
 */
function chunkedSearch(pre: HTMLElement, body: HTMLElement): SearchProvider {
  const base = createDomSearchProvider({ root: pre, skip: (e) => e.classList.contains('odv-code-ln') })
  let anchor: HTMLElement | undefined
  return {
    ...base,
    async select(i) {
      const res = await base.select(i)
      const range = res.element
      try {
        if (!range || range instanceof Element) return res
        const code = range.startContainer.parentElement?.closest('.odv-code-text') as HTMLElement | null
        const chunk = code?.parentElement
        if (!code || !chunk) return res
        const before = document.createRange()
        before.setStart(code, 0)
        before.setEnd(range.startContainer, range.startOffset)
        const text = before.toString()
        const line = (text.match(/\n/g) ?? []).length
        const lh = parseFloat(getComputedStyle(pre).lineHeight) || 21
        anchor ??= body.appendChild(el('span', 'odv-code-anchor'))
        anchor.setAttribute('aria-hidden', 'true')
        anchor.style.top = `${chunk.offsetTop + line * lh}px`
        anchor.style.left = `calc(${code.offsetLeft}px + ${columnAfter(text)}ch)`
        anchor.style.height = `${lh}px`
        anchor.style.width = `${Math.min(Math.max(range.toString().length, 1), 200)}ch`
        anchor.style.scrollMarginLeft = '12ch'
        anchor.style.scrollMarginRight = '6ch'
        return { ...res, element: anchor }
      } catch {
        return res
      }
    },
  }
}

/**
 * Source code / JSON / XML / YAML with line numbers and (optional) syntax
 * highlighting. JSON is pretty-printed when it parses; otherwise (or for other
 * languages) the text is shown as-is.
 */
export const render: Renderer = async ({ container, bytes, type: docType, filename, options, warn, signal }) => {
  let text = decodeText(bytes)
  const isJson = docType === 'json' || (docType !== 'code' && /\.(json|jsonl|geojson)$/i.test(filename ?? ''))
  const type = isJson ? 'json' : 'code'
  if (isJson) {
    try {
      text = JSON.stringify(JSON.parse(text), null, 2)
    } catch {
      /* not valid JSON: show raw */
    }
  }
  ensureStyles('odv-code-styles', CODE_CSS)
  ensureStyles('odv-code-tokens', TOKEN_CSS)

  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop()
  text = lines.join('\n')

  const tuning = options.code
  const language = tuning?.language?.trim() || undefined
  const langKey = language ?? (isJson ? 'json' : languageOf(filename, type))

  // Highlight BEFORE resolving so search ranges are never invalidated later.
  let columns: HTMLElement[] | undefined
  if (tuning?.highlight !== false && languageFor(langKey) && canHighlight(text, tuning?.maxHighlightLength ?? DEFAULT_MAX_HIGHLIGHT)) {
    try {
      const html = await highlightHtml(text, langKey)
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
      if (html !== undefined) {
        const built = highlightedColumns(html)
        // The markup must reproduce the source exactly; otherwise show it plain.
        if (built.map((c) => c.textContent).join('\n') === text) columns = built
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') throw err
      warn({
        code: 'code/highlight-failed',
        message: `Syntax highlighting could not be loaded; showing plain text. ${err instanceof Error ? err.message : ''}`.trim(),
      })
    }
  }
  columns ??= plainColumns(lines)

  const pre = el('pre', 'odv-code')
  pre.setAttribute('data-language', language ?? languageOf(filename, type))
  pre.style.setProperty('--odv-code-digits', String(Math.max(3, String(lines.length).length)))
  pre.style.setProperty('--odv-code-cols', String(maxColumns(lines)))
  const body = el('div', 'odv-code-body')
  const frag = document.createDocumentFragment()
  columns.forEach((code, c) => {
    const first = c * CHUNK_LINES
    const count = Math.min(CHUNK_LINES, lines.length - first)
    const chunk = el('div', 'odv-code-chunk')
    if (count !== CHUNK_LINES) chunk.style.setProperty('--odv-code-n', String(count))
    const ln = el('span', 'odv-code-ln')
    ln.setAttribute('aria-hidden', 'true')
    let nums = String(first + 1)
    for (let n = first + 2; n <= first + count; n++) nums += `\n${n}`
    ln.textContent = nums
    chunk.append(ln, code)
    frag.appendChild(chunk)
  })
  body.appendChild(frag)
  pre.appendChild(body)
  container.appendChild(pre)
  const stopCopy = installChunkCopy(pre, '.odv-code-text')

  return {
    type,
    meta: { type, pageCount: 1 },
    search: chunkedSearch(pre, body),
    // From the data, not the DOM: the lines are what is displayed, without the line numbers.
    getText: async (page) => (page === undefined || page === 1 ? lines.join('\n') : ''),
    destroy() {
      stopCopy()
      container.replaceChildren()
    },
  }
}
