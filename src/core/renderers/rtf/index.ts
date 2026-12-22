import type { Renderer } from '../../types'
import { ACCENT_TEXT } from '../../accent'
import { resolveMessages } from '../../messages'
import { createDomSearchProvider } from '../../search/dom'
import { ensureStyles } from '../../styles'
import { parseRtf, type RtfBlock, type RtfFormat, type RtfParagraph, type RtfRun, type RtfTable } from './parser'

/**
 * RTF viewer: a readable preview, not a layout engine. The parser
 * (`./parser.ts`) turns the bytes into a plain model; this file builds DOM from
 * it with `createElement` / `textContent` only (never `innerHTML`), so nothing
 * in the file can become markup. Pictures are PNG/JPEG blobs behind object
 * URLs (revoked on destroy); links are limited to http, https and mailto.
 */

const TWIP = 1 / 15 // CSS px per twip (1 twip = 1/20 pt = 1/15 px)
const SAFE_COLOR = /^#[0-9a-f]{6}$/i
const SAFE_FONT = /^[\w "',-]{1,200}$/
const SAFE_LINK = /^(?:https?:|mailto:)/i
/** Build the DOM in slices so a huge document doesn't freeze the page while it is built. */
const SLICE = 400

const px = (twips: number, max = 2000): string => `${Math.max(-max, Math.min(max, twips * TWIP)).toFixed(1)}px`

function styleRun(el: HTMLElement, fmt: RtfFormat, fonts: Record<number, string>): void {
  const s = el.style
  if (fmt.bold) s.fontWeight = '700'
  if (fmt.italic) s.fontStyle = 'italic'
  const deco = [fmt.underline ? 'underline' : '', fmt.strike ? 'line-through' : ''].filter(Boolean).join(' ')
  if (deco) s.textDecoration = deco
  let size = fmt.size
  if (fmt.sup || fmt.sub) {
    s.verticalAlign = fmt.sup ? 'super' : 'sub'
    size = size ? size * 0.75 : undefined
    if (!size) s.fontSize = '0.75em'
  }
  if (size && size >= 1) s.fontSize = `${Math.min(size, 400)}pt`
  if (fmt.color && SAFE_COLOR.test(fmt.color)) s.color = fmt.color
  if (fmt.background && SAFE_COLOR.test(fmt.background)) s.backgroundColor = fmt.background
  const family = fmt.font !== undefined ? fonts[fmt.font] : undefined
  if (family && SAFE_FONT.test(family)) s.fontFamily = family
}

function hasStyle(fmt: RtfFormat): boolean {
  return fmt.bold || fmt.italic || fmt.underline || fmt.strike || fmt.sup || fmt.sub || !!fmt.size || !!fmt.color || !!fmt.background || fmt.font !== undefined
}

export const render: Renderer = async ({ container, bytes, signal, warn, options }) => {
  const m = resolveMessages(options.messages)
  const doc = parseRtf(bytes)
  if (!doc.hasHeader) warn({ code: 'rtf/no-header', message: 'This file does not start with "{\\rtf", so it may not be an RTF document.' })
  if (doc.truncated) warn({ code: 'rtf/truncated', message: 'This RTF document is very large; only the first part is shown.' })
  if (doc.unsupportedPictures > 0) {
    warn({ code: 'rtf/unsupported-pictures', message: `${doc.unsupportedPictures} picture(s) in a format browsers can't show (EMF/WMF/...) were left out.`, details: { count: doc.unsupportedPictures } })
  }

  ensureStyles('odv-rtf-styles', RTF_CSS)
  const wrapper = document.createElement('div')
  wrapper.className = 'odv-rtf'
  const page = document.createElement('article')
  page.className = 'odv-rtf-page'
  page.setAttribute('role', 'document')
  const baseFont = doc.defaultFont !== undefined ? doc.fonts[doc.defaultFont] : undefined
  if (baseFont && SAFE_FONT.test(baseFont)) page.style.fontFamily = baseFont
  wrapper.appendChild(page)
  container.appendChild(wrapper)

  const objectUrls: string[] = []

  function renderRun(run: RtfRun, parent: HTMLElement): void {
    if (run.type === 'break') {
      parent.appendChild(document.createElement('br'))
      return
    }
    if (run.type === 'image') {
      const url = URL.createObjectURL(new Blob([run.bytes.slice()], { type: run.mime }))
      objectUrls.push(url)
      const img = document.createElement('img')
      img.src = url
      img.alt = ''
      if (run.width && run.width > 0) img.style.width = px(run.width, 4000)
      parent.appendChild(img)
      return
    }
    const linked = run.href && SAFE_LINK.test(run.href)
    let el: HTMLElement
    if (linked) {
      const a = document.createElement('a')
      a.href = run.href!
      a.target = '_blank'
      a.rel = 'noopener noreferrer'
      el = a
    } else if (hasStyle(run.fmt)) el = document.createElement('span')
    else {
      parent.appendChild(document.createTextNode(run.text))
      return
    }
    if (hasStyle(run.fmt)) styleRun(el, run.fmt, doc.fonts)
    el.textContent = run.text
    parent.appendChild(el)
  }

  function renderParagraph(p: RtfParagraph): HTMLElement {
    const el = document.createElement('p')
    if (p.align) el.style.textAlign = p.align
    if (p.leftIndent) el.style.marginLeft = px(p.leftIndent)
    if (p.rightIndent) el.style.marginRight = px(p.rightIndent)
    if (p.firstIndent) el.style.textIndent = px(p.firstIndent)
    if (p.spaceBefore) el.style.marginTop = px(p.spaceBefore, 200)
    if (p.spaceAfter) el.style.marginBottom = px(p.spaceAfter, 200)
    if (p.marker) {
      const marker = document.createElement('span')
      marker.className = 'odv-rtf-marker'
      marker.textContent = p.marker
      el.appendChild(marker)
    }
    for (const run of p.runs) renderRun(run, el)
    // An empty paragraph still takes a line, like in a word processor.
    if (!el.firstChild || (p.runs.length === 0 && !p.marker)) el.appendChild(document.createElement('br'))
    return el
  }

  function renderTable(t: RtfTable): HTMLElement {
    const table = document.createElement('table')
    const body = document.createElement('tbody')
    for (const row of t.rows) {
      const tr = document.createElement('tr')
      for (const cell of row) {
        const td = document.createElement('td')
        if (cell.colSpan > 1) td.colSpan = Math.min(cell.colSpan, 100)
        if (cell.width && cell.width > 0) td.style.width = px(cell.width, 4000)
        for (const block of cell.blocks) td.appendChild(renderParagraph(block))
        tr.appendChild(td)
      }
      body.appendChild(tr)
    }
    table.appendChild(body)
    return table
  }

  const renderBlock = (b: RtfBlock): HTMLElement => (b.kind === 'p' ? renderParagraph(b) : renderTable(b))

  // Built off-screen and attached once: appending slice by slice would make the browser re-lay-out the
  // whole growing page after every yield.
  const body = document.createDocumentFragment()
  for (let i = 0; i < doc.blocks.length; i += SLICE) {
    if (signal?.aborted) {
      for (const u of objectUrls) URL.revokeObjectURL(u)
      wrapper.remove()
      throw new DOMException('Aborted', 'AbortError')
    }
    for (const b of doc.blocks.slice(i, i + SLICE)) body.appendChild(renderBlock(b))
    if (i + SLICE < doc.blocks.length) await new Promise<void>((r) => setTimeout(r, 0))
  }
  page.appendChild(body)
  if (doc.blocks.length === 0) {
    const empty = document.createElement('p')
    empty.className = 'odv-rtf-empty'
    empty.textContent = m.rtfEmpty
    page.appendChild(empty)
  }
  if (doc.truncated) {
    const note = document.createElement('p')
    note.className = 'odv-rtf-empty'
    note.setAttribute('role', 'note')
    note.textContent = m.rtfTruncated
    page.appendChild(note)
  }

  return {
    type: 'rtf',
    meta: { type: 'rtf', pageCount: 1 },
    pages: [page],
    search: createDomSearchProvider({ root: wrapper, pages: [page] }),
    destroy() {
      for (const u of objectUrls) URL.revokeObjectURL(u)
      objectUrls.length = 0
      container.replaceChildren()
    },
  }
}

const RTF_CSS = `
.odv-rtf{display:flex;flex-direction:column;align-items:safe center;padding:12px}
.odv-rtf-page{box-sizing:border-box;width:100%;max-width:816px;padding:56px 64px;
  background:var(--odv-page-bg,#fff);color:#000;box-shadow:var(--odv-page-shadow,0 1px 4px rgba(0,0,0,.18));
  font:11pt/1.4 Calibri,"Segoe UI",system-ui,-apple-system,Arial,sans-serif;white-space:pre-wrap;
  word-wrap:break-word;overflow-wrap:anywhere}
.odv-rtf-page p{margin:0 0 .6em;min-height:1em}
.odv-rtf-page a{color:${ACCENT_TEXT};text-decoration:underline}
.odv-rtf-page img{max-width:100%;height:auto;vertical-align:middle}
.odv-rtf-page table{border-collapse:collapse;margin:0 0 .8em;max-width:100%}
.odv-rtf-page td{border:1px solid #c8ccd2;padding:4px 8px;vertical-align:top}
.odv-rtf-page td p{margin:0}
.odv-rtf-marker{display:inline-block;min-width:1.6em;white-space:pre}
.odv-rtf-empty{color:#57606a;font-style:italic}
`
