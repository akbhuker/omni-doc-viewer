/**
 * Copy support for the chunked text and code views.
 *
 * Both views put every ~250-1000 lines in a box with `content-visibility:auto`, so the browser lays out only
 * what is on screen. Chrome and Safari still serialize skipped chunks when a selection spans them, so Ctrl+A,
 * Ctrl+C copies the whole file. Firefox leaves skipped content out of the selection text (Selection.toString()
 * and, with it, the copied text), which would silently cut a large file down to the few chunks that happen to
 * be near the viewport.
 *
 * `installChunkCopy` listens for `copy` and, only when the browser's own text is SHORTER than the text of the
 * chunks the selection covers, puts the full text on the clipboard instead. Where the browser already gets it
 * right (everywhere else) the listener does nothing, so the native copy (and its rich-text flavour) is untouched.
 */

/**
 * The plain text of `range` limited to the text inside `chunks` (the line-number gutter, being outside them,
 * is never included). Chunks are separate boxes whose joining newline is not part of any of them, so it is
 * added between them, exactly as the source file had it.
 */
export function chunkedSelectionText(range: Range, chunks: Iterable<Element>): string {
  const parts: string[] = []
  for (const chunk of chunks) {
    if (!range.intersectsNode(chunk)) continue
    const part = document.createRange()
    part.selectNodeContents(chunk)
    if (chunk.contains(range.startContainer)) part.setStart(range.startContainer, range.startOffset)
    if (chunk.contains(range.endContainer)) part.setEnd(range.endContainer, range.endOffset)
    // A chunk the selection only touches at its edge contributes nothing, not a stray newline.
    if (!part.collapsed) parts.push(part.toString())
  }
  return parts.join('\n')
}

/** Start the copy fix-up for the chunks matching `chunkSelector` under `root`. Returns a function that stops it. */
export function installChunkCopy(root: HTMLElement, chunkSelector: string): () => void {
  const doc = root.ownerDocument
  const onCopy = (e: ClipboardEvent): void => {
    if (e.defaultPrevented || !e.clipboardData) return
    const sel = doc.getSelection()
    if (!sel || sel.isCollapsed || sel.rangeCount !== 1) return
    const range = sel.getRangeAt(0)
    if (!range.intersectsNode(root)) return
    const native = sel.toString()
    const full = chunkedSelectionText(range, root.querySelectorAll(chunkSelector))
    if (full.length <= native.length) return
    e.clipboardData.setData('text/plain', full)
    e.preventDefault()
  }
  doc.addEventListener('copy', onCopy)
  return () => doc.removeEventListener('copy', onCopy)
}
