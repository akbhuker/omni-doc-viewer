/**
 * Copying across chunked text: Firefox leaves `content-visibility:auto` chunks that are being skipped out of
 * the selection text, so the copy handler rebuilds it. These tests use plain chunks (no renderer) so they check
 * the helper itself in every engine.
 */
import { describe, it, expect, afterEach } from 'vitest'
import { chunkedSelectionText, installChunkCopy } from '../../src/core/renderers/chunk-copy'
import { copiedText } from '../helpers/copy'

let stage: HTMLDivElement | undefined
let stop: (() => void) | undefined
afterEach(() => {
  stop?.()
  stop = undefined
  stage?.remove()
  getSelection()?.removeAllRanges()
})

/** Ten chunks of 3 lines, far taller than the 100 px scroller, each skipped by the browser when off screen. */
function mount(): { root: HTMLElement; chunks: HTMLElement[]; src: string } {
  stage = document.createElement('div')
  stage.style.cssText = 'width:300px;height:100px;overflow:auto'
  const root = document.createElement('div')
  const chunks = Array.from({ length: 10 }, (_, c) => {
    const pre = document.createElement('pre')
    pre.className = 'chunk'
    pre.style.cssText = 'margin:0;content-visibility:auto;contain-intrinsic-block-size:auto 60px'
    pre.textContent = [0, 1, 2].map((l) => `line ${c * 3 + l}`).join('\n')
    root.appendChild(pre)
    return pre
  })
  stage.appendChild(root)
  document.body.appendChild(stage)
  return { root, chunks, src: chunks.map((c) => c.textContent).join('\n') }
}
const frame = () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())))

describe('chunkedSelectionText', () => {
  it('joins the chunks a range covers with the newline the source had, and clips the first and last', async () => {
    const { chunks, src } = mount()
    await frame()
    const all = document.createRange()
    all.selectNodeContents(stage!)
    expect(chunkedSelectionText(all, chunks)).toBe(src)

    const part = document.createRange()
    part.setStart(chunks[2]!.firstChild!, 3) // "line 6" -> "e 6"
    part.setEnd(chunks[7]!.firstChild!, 6) // up to "line 21"
    const expected = src.slice(src.indexOf('line 6') + 3, src.indexOf('line 21') + 6)
    expect(chunkedSelectionText(part, chunks)).toBe(expected)
  })

  it('adds no stray newline for a chunk the range only touches at its edge', () => {
    const { chunks } = mount()
    const r = document.createRange()
    r.setStart(chunks[0]!.firstChild!, 0)
    r.setEnd(chunks[1]!, 0) // ends exactly where chunk 1 begins
    expect(chunkedSelectionText(r, chunks)).toBe(chunks[0]!.textContent)
  })
})

describe('installChunkCopy', () => {
  it('copies the whole selection, whatever the browser skipped, and stops when asked', async () => {
    const { root, src } = mount()
    await frame()
    stop = installChunkCopy(root, '.chunk')
    getSelection()!.selectAllChildren(stage!)
    expect(copiedText()).toBe(src)
    stop()
    stop = undefined
    // After stop() nothing is intercepted: the result is just the browser's own text.
    const ev = new ClipboardEvent('copy', { clipboardData: new DataTransfer(), bubbles: true, cancelable: true })
    document.body.dispatchEvent(ev)
    expect(ev.defaultPrevented).toBe(false)
  })

  it('leaves the copy alone when the browser already has all the text', async () => {
    const { root, chunks } = mount()
    for (const c of chunks) c.style.contentVisibility = 'visible'
    await frame()
    stop = installChunkCopy(root, '.chunk')
    getSelection()!.selectAllChildren(stage!)
    const ev = new ClipboardEvent('copy', { clipboardData: new DataTransfer(), bubbles: true, cancelable: true })
    document.body.dispatchEvent(ev)
    expect(ev.defaultPrevented).toBe(false)
  })
})
