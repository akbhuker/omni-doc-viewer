import { type Renderer, type RenderWarning } from '../types'
import { ACCENT_TEXT } from '../accent'
import { createDomSearchProvider } from '../search/dom'
import { decodeText } from './text'
import { loadSanitizer } from '../sanitize'
import { ensureStyles } from '../styles'
import { confine } from '../contain'
import { cleanTitle, createDomOutline } from '../outline'
import { TOKEN_CSS, DEFAULT_MAX_HIGHLIGHT, canHighlight, highlightHtml, languageFor, replaceWithHighlighted } from './code-highlight'

/**
 * Render Markdown to HTML. `marked` and `dompurify` are imported lazily, so a
 * consumer who never opens a Markdown file ships neither.
 *
 * SECURITY: the file is untrusted input, so the generated HTML is run through
 * DOMPurify before it touches the DOM — this strips `<script>`, inline event
 * handlers, `javascript:` URLs, etc., preventing XSS from a malicious document.
 *
 * The article is also a containment boundary (see `confine`): an inline `style=""` may stay, but a
 * `position: fixed` / `absolute` box in it is laid out against, and clipped to, the article, so a file
 * cannot paint over (or take the clicks of) the page around the viewer.
 */
export const render: Renderer = async ({ container, bytes, options, warn }) => {
  const source = decodeText(bytes)

  const article = document.createElement('article')
  article.className = 'odv-markdown'
  confine(article, { scrollX: true })
  injectMarkdownStyles()

  try {
    const { marked } = await import('marked')
    const DOMPurify = await loadSanitizer()
    const rawHtml = await marked.parse(source, { gfm: true, breaks: false })
    // No <style> / <link>: a stylesheet in the file is not scoped to it, it would restyle the whole page
    // (and could hide or paint over the viewer's own overlays, such as the watermark). `style=""` on an
    // element is kept: it only reaches that element, and `confine` keeps it inside the article. A popover
    // is shown in the browser's top layer, which no containment reaches, so the attributes that make one
    // (and the invokers that open it on hover or click) go too.
    article.innerHTML = DOMPurify.sanitize(rawHtml, {
      FORBID_TAGS: ['style', 'link', 'meta', 'base'],
      FORBID_ATTR: ['popover', 'popovertarget', 'popovertargetaction', 'interestfor', 'command', 'commandfor'],
    })
    if (options.code?.highlight !== false) await highlightFences(article, options.code?.maxHighlightLength ?? DEFAULT_MAX_HIGHLIGHT, warn)
  } catch {
    // If parsing/sanitizing is unavailable, fall back to readable plain text.
    const pre = document.createElement('pre')
    pre.style.whiteSpace = 'pre-wrap'
    pre.textContent = source
    article.replaceChildren(pre)
  }

  container.appendChild(article)

  const outline = createDomOutline(
    Array.from(article.querySelectorAll<HTMLElement>('h1,h2,h3,h4,h5,h6')).map((h) => ({
      title: cleanTitle(h.textContent),
      level: Number(h.tagName.slice(1)),
      page: 1,
      element: h,
    })),
  )

  return {
    type: 'markdown',
    meta: { type: 'markdown' },
    search: createDomSearchProvider({ root: article }),
    outline,
    destroy() {
      container.replaceChildren()
    },
  }
}

/**
 * Highlight fenced blocks (`pre > code.language-x`) of already-sanitized HTML.
 * Only the code element's children are replaced, with nodes built from
 * `createElement` / text nodes (never `innerHTML`), and only when the text is
 * unchanged. `maxLength` is a budget shared by every fence in the document.
 * Unknown languages stay plain; a load failure leaves the rest plain and warns once.
 */
async function highlightFences(article: HTMLElement, maxLength: number, warn: (w: RenderWarning) => void): Promise<void> {
  let budget = maxLength
  for (const code of article.querySelectorAll<HTMLElement>('pre > code[class*="language-"]')) {
    const lang = /(?:^|\s)language-(\S+)/.exec(code.className)?.[1]
    const text = code.textContent ?? ''
    if (!languageFor(lang) || !canHighlight(text, budget)) continue
    budget -= text.length
    try {
      const html = await highlightHtml(text, lang!)
      if (html !== undefined) replaceWithHighlighted(code, html, text)
    } catch (err) {
      warn({
        code: 'code/highlight-failed',
        message: `Syntax highlighting could not be loaded; showing plain code. ${err instanceof Error ? err.message : ''}`.trim(),
      })
      return
    }
  }
}

const MARKDOWN_CSS = `
.odv-markdown{max-width:820px;margin:0 auto;padding:24px 28px;
  font:15px/1.7 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;
  color:var(--odv-fg,#1f2328);word-wrap:break-word}
.odv-markdown h1,.odv-markdown h2,.odv-markdown h3,.odv-markdown h4{
  margin:1.4em 0 .6em;font-weight:650;line-height:1.25}
.odv-markdown h1{font-size:1.9em;padding-bottom:.3em;border-bottom:1px solid var(--odv-border,#e2e5ea)}
.odv-markdown h2{font-size:1.5em;padding-bottom:.3em;border-bottom:1px solid var(--odv-border,#e2e5ea)}
.odv-markdown h3{font-size:1.25em}
.odv-markdown p,.odv-markdown ul,.odv-markdown ol,.odv-markdown blockquote{margin:0 0 1em}
.odv-markdown a{color:${ACCENT_TEXT};text-decoration:none}
.odv-markdown a:hover{text-decoration:underline}
.odv-markdown code{background:var(--odv-surface-alt,#f1f3f6);border-radius:5px;padding:.15em .4em;font-size:.88em;
  font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
.odv-markdown pre{background:var(--odv-surface-alt,#f6f8fa);border:1px solid var(--odv-border,#e2e5ea);border-radius:8px;padding:14px 16px;
  overflow:auto}
.odv-markdown pre code{background:none;padding:0}
.odv-markdown blockquote{padding:0 1em;color:var(--odv-fg-muted,#57606a);border-left:.25em solid var(--odv-border,#d0d7de)}
.odv-markdown img{max-width:100%}
.odv-markdown table{border-collapse:collapse;margin:0 0 1em;display:block;overflow:auto}
.odv-markdown th,.odv-markdown td{border:1px solid var(--odv-border,#d0d7de);padding:6px 13px}
.odv-markdown th{background:var(--odv-surface-alt,#f6f8fa);font-weight:600}
.odv-markdown hr{height:1px;background:var(--odv-border,#e2e5ea);border:0;margin:1.5em 0}
`

function injectMarkdownStyles(): void {
  ensureStyles('odv-markdown-styles', MARKDOWN_CSS)
  ensureStyles('odv-code-tokens', TOKEN_CSS)
}
