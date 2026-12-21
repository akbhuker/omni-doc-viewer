/**
 * Real engines: search toggles (pdf.js + DOM provider), Ctrl/Cmd zoom keys with a
 * crisp re-raster, and fullscreen layout of the React viewer.
 */
import { describe, it, expect, afterEach } from 'vitest'
import { createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { createViewer } from '../../src/core'
import type { ViewerController } from '../../src/core'
import { DocViewer, type ViewerHandle } from '../../src/react'
import manyPagesUrl from '../fixtures/generated/many-pages.pdf?url'
import sampleUrl from '../../demo/public/samples/sample.pdf?url'
import docxUrl from '../../demo/public/samples/sample.docx?url'

let viewer: ViewerController | undefined
let root: HTMLDivElement | undefined
afterEach(() => {
  viewer?.destroy()
  viewer = undefined
  root?.remove()
  root = undefined
})

async function until(cond: () => boolean, timeout = 15_000): Promise<void> {
  const start = performance.now()
  while (!cond()) {
    if (performance.now() - start > timeout) throw new Error('timeout')
    await new Promise((r) => setTimeout(r, 50))
  }
}

function mountViewer(): ViewerController {
  root = document.createElement('div')
  root.innerHTML = '<div id="stage" style="width:800px;height:600px;overflow:auto"><div id="host"></div></div>'
  document.body.appendChild(root)
  viewer = createViewer({
    host: root.querySelector<HTMLElement>('#host')!,
    scrollElement: root.querySelector<HTMLElement>('#stage')!,
    pagination: true,
    initialViewMode: 'paged',
  })
  return viewer
}

describe('search toggles with real providers', () => {
  it('pdf.js: caseSensitive and wholeWord narrow the matches, and stick across queries', async () => {
    const v = mountViewer()
    await v.load(manyPagesUrl)
    expect(await v.search('page 15 of')).toBe(1)
    expect(await v.search('PAGE 15 of', { caseSensitive: true })).toBe(0)
    expect(v.getState().search).toMatchObject({ caseSensitive: true, wholeWord: false })
    // Options omitted: case sensitivity is still on.
    expect(await v.search('Page 15 of')).toBe(1)
    expect(await v.search('Page 15', { caseSensitive: false })).toBe(11) // pages 15 and 150-159
    expect(await v.search('Page 15', { wholeWord: true })).toBe(1)
    expect(v.getState().search).toMatchObject({ query: 'Page 15', total: 1, wholeWord: true })
  })

  it('DOM provider (docx): caseSensitive and wholeWord are honoured', async () => {
    const v = mountViewer()
    await v.load(docxUrl)
    const loose = await v.search('OMNI-DOC-VIEWER')
    expect(loose).toBeGreaterThanOrEqual(1)
    expect(await v.search('OMNI-DOC-VIEWER', { caseSensitive: true })).toBe(0)
    expect(await v.search('omni-doc-viewer', { caseSensitive: true })).toBeGreaterThanOrEqual(1)
    // "omni-doc-viewer" inside a longer word does not count as a whole word.
    expect(await v.search('omni-doc-viewe', { caseSensitive: false, wholeWord: true })).toBe(0)
    v.clearSearch()
    expect(v.getState().search).toMatchObject({ query: '', caseSensitive: false, wholeWord: true })
  })
})

describe('Ctrl/Cmd zoom keys', () => {
  it('zoom the pdf and re-rasterize crisply', async () => {
    const v = mountViewer()
    await v.load(sampleUrl, { pdf: { scale: 1 } })
    const canvas = () => root!.querySelector('canvas')
    await until(() => canvas() !== null)
    const before = canvas()!.width
    const key = (k: string, extra: KeyboardEventInit = {}) =>
      v.handleKeyDown(new KeyboardEvent('keydown', { key: k, ctrlKey: true, cancelable: true, ...extra }))
    expect(key('=')).toBe(true)
    expect(key('+', { ctrlKey: false, metaKey: true })).toBe(true)
    expect(v.getState().zoom).toBe(1.4)
    await until(() => (canvas()?.width ?? 0) >= before * 1.3)
    expect(key('0')).toBe(true)
    expect(v.getState().zoom).toBe(1)
    await until(() => (canvas()?.width ?? 0) <= before * 1.1)
  })
})

describe('fullscreen layout', () => {
  let reactRoot: Root | undefined
  afterEach(async () => {
    reactRoot?.unmount()
    reactRoot = undefined
    if (document.fullscreenElement) await document.exitFullscreen().catch(() => {})
  })

  it('fills the screen even though the body has an inline height and the root a radius', async () => {
    root = document.createElement('div')
    document.body.appendChild(root)
    reactRoot = createRoot(root)
    let handle: ViewerHandle | null = null
    reactRoot.render(
      createElement(DocViewer, { ref: (h: ViewerHandle | null) => (handle = h), source: sampleUrl, pagination: true, height: 300 }),
    )
    await until(() => handle?.getState().status === 'loaded')
    const el = handle!.getElement()!
    const body = el.querySelector<HTMLElement>('.odv-pg-body')!
    expect(body.getBoundingClientRect().height).toBe(300)
    expect(getComputedStyle(el).borderRadius).toBe('10px')

    if (!document.fullscreenEnabled) {
      console.warn('fullscreenEnabled is false in this test frame: layout check skipped')
      expect(el.querySelector('[aria-label="Fullscreen"]')).toBeNull()
      return
    }
    // Fullscreen needs a user gesture: click the real toolbar button. The button appears when React re-renders with the
    // loaded status, a moment after the controller reports it: wait for it rather than racing that render.
    await until(() => el.querySelector('[aria-label="Fullscreen"]') !== null)
    const { userEvent } = await import('vitest/browser')
    await userEvent.click(el.querySelector<HTMLElement>('[aria-label="Fullscreen"]')!)
    await until(() => document.fullscreenElement === el)
    await until(() => el.querySelector('[aria-label="Exit fullscreen"]') !== null)
    const r = el.getBoundingClientRect()
    expect(r.width).toBe(window.innerWidth)
    expect(r.height).toBe(window.innerHeight)
    expect(getComputedStyle(el).borderRadius).toBe('0px')
    expect(body.getBoundingClientRect().height).toBeGreaterThan(300)
    const bar = el.querySelector<HTMLElement>('.odv-pg-bar')!.getBoundingClientRect()
    expect(body.getBoundingClientRect().height + bar.height).toBeCloseTo(window.innerHeight, 0)
    await handle!.toggleFullscreen()
    await until(() => document.fullscreenElement === null)
    expect(body.getBoundingClientRect().height).toBe(300)
  })
})
