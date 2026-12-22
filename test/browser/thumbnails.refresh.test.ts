/**
 * A thumbnail that is a copy of its page is made again when the page changes after the copy was made (the
 * PowerPoint engine draws its charts in timeouts after load; see thumbnails.pptx.test.ts for that case), and
 * only for changes to the document itself.
 */
import { describe, it, expect, afterEach } from 'vitest'
import { createViewer, createThumbnailStrip } from '../../src/core'
import type { ViewerController, ThumbnailStrip } from '../../src/core'
import sampleUrl from '../../demo/public/samples/sample.pptx?url'

let viewer: ViewerController | undefined
let strip: ThumbnailStrip | undefined
let root: HTMLDivElement
afterEach(() => {
  strip?.destroy()
  strip = undefined
  viewer?.destroy()
  viewer = undefined
  root?.remove()
})

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
async function until(cond: () => boolean, timeout = 60_000): Promise<void> {
  const start = performance.now()
  while (!cond()) {
    if (performance.now() - start > timeout) throw new Error('timeout')
    await sleep(50)
  }
}

async function setup(): Promise<{ aside: HTMLElement; slides: HTMLElement[]; content: (n: number) => HTMLElement | null }> {
  root = document.createElement('div')
  root.innerHTML =
    '<div id="stage" style="width:800px;height:500px;overflow:auto"><div id="host"></div></div><aside id="thumbs" style="width:160px;height:500px;overflow:auto"></aside>'
  document.body.appendChild(root)
  viewer = createViewer({
    host: root.querySelector<HTMLElement>('#host')!,
    scrollElement: root.querySelector<HTMLElement>('#stage')!,
    pagination: true,
    watermark: 'DRAFT',
  })
  await viewer.load(sampleUrl)
  const aside = root.querySelector<HTMLElement>('#thumbs')!
  strip = createThumbnailStrip(viewer, { container: aside, width: 120 })
  await until(() => aside.querySelectorAll('.odv-thumb-content').length === 2)
  const content = (n: number): HTMLElement | null => aside.querySelector<HTMLElement>(`.odv-thumb[data-odv-page="${n}"] .odv-thumb-content`)
  return { aside, slides: viewer.getResult()!.pages!, content }
}

function addMarker(slide: HTMLElement, text: string): void {
  const el = document.createElement('div')
  el.className = 'late-marker'
  el.textContent = text
  slide.appendChild(el)
}

describe('thumbnail copies follow their page', () => {
  it('shows what the page gains after the thumbnail was made, once, without piling up copies', async () => {
    const { slides, content } = await setup()
    expect(content(1)!.textContent).not.toContain('late-chart')
    addMarker(slides[0]!, 'late-chart')
    await until(() => content(1)!.textContent!.includes('late-chart'))
    expect(content(1)!.querySelectorAll('.late-marker')).toHaveLength(1)
    expect(root.querySelectorAll('.odv-thumb-content')).toHaveLength(2)
    // The other slide's thumbnail was not touched.
    expect(content(2)!.textContent).not.toContain('late-chart')
  })

  it('makes one new copy for a burst of changes, not one per change', async () => {
    const { slides, content } = await setup()
    const first = content(1)!
    for (let i = 0; i < 20; i++) addMarker(slides[0]!, `burst-${i}`)
    await until(() => content(1) !== first)
    const second = content(1)!
    expect(second.querySelectorAll('.late-marker')).toHaveLength(20)
    await sleep(700)
    expect(content(1)).toBe(second) // quiet again: nothing more is made
  })

  it('does not copy again for the viewer\'s own writes (watermark layer, zoom, page display)', async () => {
    const { slides, content } = await setup()
    const first = [content(1)!, content(2)!]
    viewer!.setWatermark('CONFIDENTIAL')
    viewer!.setZoom(1.5)
    viewer!.goToPage(2)
    slides[0]!.style.display = 'none'
    await sleep(800)
    expect(content(1)).toBe(first[0])
    expect(content(2)).toBe(first[1])
  })

  it('stops watching when the strip is destroyed', async () => {
    const { aside, slides, content } = await setup()
    const first = content(1)!
    strip!.destroy()
    strip = undefined
    expect(aside.querySelector('.odv-thumb-content')).toBeNull()
    addMarker(slides[0]!, 'after-destroy')
    await sleep(800)
    expect(aside.querySelector('.odv-thumb-content')).toBeNull() // nothing was drawn into the emptied strip
    expect(first.querySelector('.late-marker')).toBeNull() // and the detached copy was not touched
  })

  it('stops watching when the document changes (the strip is rebuilt)', async () => {
    const { aside, slides } = await setup()
    const old = slides[0]!
    await viewer!.load(sampleUrl)
    await until(() => aside.querySelectorAll('.odv-thumb-content').length === 2)
    const copies = Array.from(aside.querySelectorAll('.odv-thumb-content'))
    addMarker(old, 'old-document')
    await sleep(800)
    expect(Array.from(aside.querySelectorAll('.odv-thumb-content'))).toEqual(copies)
    expect(aside.textContent).not.toContain('old-document')
  })
})
