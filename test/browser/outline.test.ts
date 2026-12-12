/**
 * Real engines: pdf.js bookmarks, docx-preview headings, marked headings and
 * PPTX slide titles, through the viewer controller and the outline tree.
 */
import { describe, it, expect, afterEach, vi } from 'vitest'
import JSZip from 'jszip'
import { createViewer, createOutlineTree } from '../../src/core'
import type { OutlineItem, ViewerController } from '../../src/core'
import outlinePdfUrl from '../fixtures/generated/outline.pdf?url'
import headingsDocxUrl from '../fixtures/generated/headings.docx?url'
import titledPptxUrl from '../fixtures/generated/titled.pptx?url'
import samplePdfUrl from '../../demo/public/samples/sample.pdf?url'

let viewer: ViewerController | undefined
let root: HTMLDivElement
afterEach(() => {
  viewer?.destroy()
  viewer = undefined
  root?.remove()
  vi.restoreAllMocks()
})

async function until(cond: () => boolean, timeout = 15_000): Promise<void> {
  const start = performance.now()
  while (!cond()) {
    if (performance.now() - start > timeout) throw new Error('timeout')
    await new Promise((r) => setTimeout(r, 40))
  }
}

function mount(mode: 'paged' | 'continuous' = 'continuous') {
  root = document.createElement('div')
  root.innerHTML =
    '<div style="display:flex;height:500px;width:900px"><aside id="side" style="width:240px;height:500px;overflow:auto"></aside>' +
    '<div id="stage" style="width:650px;height:500px;overflow:auto"><div id="host"></div></div></div>'
  document.body.appendChild(root)
  const host = root.querySelector<HTMLElement>('#host')!
  const stage = root.querySelector<HTMLElement>('#stage')!
  const side = root.querySelector<HTMLElement>('#side')!
  viewer = createViewer({ host, scrollElement: stage, pagination: true, initialViewMode: mode, initialZoom: 1 })
  return { host, stage, side, viewer }
}

const shape = (items: OutlineItem[]): unknown[] =>
  items.map((i) => ({ title: i.title, level: i.level, page: i.page, url: i.url, children: shape(i.children) }))

describe('pdf outline (pdf.js)', () => {
  it('lists nested bookmarks resolved to pages, URLs and unresolvable labels', async () => {
    const { viewer } = mount()
    await viewer.load(outlinePdfUrl)
    expect(viewer.getState().capabilities.outline).toBe(true)
    const items = await viewer.getOutline()
    expect(shape(items)).toEqual([
      {
        title: 'Chapter 1',
        level: 1,
        page: 1,
        url: undefined,
        children: [
          { title: 'Section 1.1', level: 2, page: 2, url: undefined, children: [] },
          { title: 'Section 1.2 (named)', level: 2, page: 3, url: undefined, children: [] },
        ],
      },
      {
        title: 'Chapter 2',
        level: 1,
        page: 4,
        url: undefined,
        children: [
          { title: 'Example site', level: 2, page: undefined, url: 'https://example.com/', children: [] },
          { title: 'Missing target', level: 2, page: undefined, url: undefined, children: [] },
        ],
      },
      { title: 'Appendix', level: 1, page: 5, url: undefined, children: [] },
    ])
  })

  it('has no outline capability for a PDF without bookmarks', async () => {
    const { viewer } = mount()
    await viewer.load(samplePdfUrl)
    expect(viewer.getState().capabilities.outline).toBe(false)
    expect(viewer.getResult()!.outline).toBeUndefined()
    expect(await viewer.getOutline()).toEqual([])
  })

  it('goes to a named destination page in paged mode', async () => {
    const { viewer } = mount('paged')
    await viewer.load(outlinePdfUrl)
    const [ch1] = await viewer.getOutline()
    await viewer.goToOutlineItem(ch1!.children[1]!)
    expect(viewer.getPage()).toBe(3)
    const pages = viewer.getResult()!.pages!
    expect(pages[2]!.style.display).toBe('')
    expect(pages[0]!.style.display).toBe('none')
  })

  it('scrolls to the destination height inside a page (continuous mode)', async () => {
    const { viewer, stage } = mount('continuous')
    await viewer.load(outlinePdfUrl)
    const [ch1] = await viewer.getOutline()
    const pages = viewer.getResult()!.pages!
    // Section 1.1 points 400pt up on page 2 = just over half way down a 792pt page.
    await viewer.goToOutlineItem(ch1!.children[0]!)
    const pageRect = pages[1]!.getBoundingClientRect()
    const stageRect = stage.getBoundingClientRect()
    await until(() => Math.abs(pages[1]!.getBoundingClientRect().top - stage.getBoundingClientRect().top) > pageRect.height * 0.3)
    const offsetIntoPage = stageRect.top - pages[1]!.getBoundingClientRect().top
    expect(offsetIntoPage / pageRect.height).toBeGreaterThan(0.4)
    expect(offsetIntoPage / pageRect.height).toBeLessThan(0.55)
    expect(viewer.getPage()).toBe(2)
  })

  it('opens a URL entry in a new tab with noopener,noreferrer; labels do nothing', async () => {
    const { viewer } = mount()
    await viewer.load(outlinePdfUrl)
    const open = vi.spyOn(window, 'open').mockImplementation(() => null)
    const [, ch2] = await viewer.getOutline()
    await viewer.goToOutlineItem(ch2!.children[0]!)
    expect(open).toHaveBeenCalledWith('https://example.com/', '_blank', 'noopener,noreferrer')
    open.mockClear()
    await viewer.goToOutlineItem(ch2!.children[1]!)
    expect(open).not.toHaveBeenCalled()
    expect(viewer.getPage()).toBe(1)
  })

  it('drives the outline tree: click navigates, aria-current follows the page, arrow keys move focus', async () => {
    const { viewer, side } = mount('paged')
    await viewer.load(outlinePdfUrl)
    const tree = createOutlineTree(viewer, { container: side })
    await until(() => side.querySelectorAll('[role="treeitem"]').length === 7)
    const item = (name: string) => side.querySelector<HTMLElement>(`[role="treeitem"][aria-label="${name}"]`)!
    expect(item('Chapter 1').getAttribute('aria-current')).toBe('page')

    item('Appendix').querySelector<HTMLElement>('.odv-ol-row')!.click()
    await until(() => viewer.getPage() === 5)
    expect(item('Appendix').getAttribute('aria-current')).toBe('page')

    viewer.goToPage(2)
    expect(item('Section 1.1').getAttribute('aria-current')).toBe('page')

    item('Chapter 2').focus()
    item('Chapter 2').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    expect(document.activeElement).toBe(item('Example site'))
    tree.destroy()
  })
})

describe('docx outline (docx-preview)', () => {
  it('lists headings nested by style, with the section as the page', async () => {
    const { viewer } = mount()
    await viewer.load(headingsDocxUrl)
    expect(viewer.getState().capabilities.outline).toBe(true)
    expect(viewer.getState().pageCount).toBe(2)
    const items = await viewer.getOutline()
    expect(shape(items)).toEqual([
      {
        title: 'Overview',
        level: 1,
        page: 1,
        url: undefined,
        children: [{ title: 'Background', level: 2, page: 1, url: undefined, children: [] }],
      },
      {
        title: 'Method',
        level: 1,
        page: 2,
        url: undefined,
        children: [
          {
            title: 'Details',
            level: 2,
            page: 2,
            url: undefined,
            children: [{ title: 'Deep dive', level: 3, page: 2, url: undefined, children: [] }],
          },
          // A custom style with outline level 2 behaves as a Heading 2.
          { title: 'Custom chapter title', level: 2, page: 2, url: undefined, children: [] },
        ],
      },
      { title: 'Results', level: 1, page: 2, url: undefined, children: [] },
    ])
  })

  it('still finds the built-in heading styles when styles.xml is missing', async () => {
    const { viewer } = mount()
    const zip = await JSZip.loadAsync(await (await fetch(headingsDocxUrl)).arrayBuffer())
    zip.remove('word/styles.xml')
    const bytes = await zip.generateAsync({ type: 'uint8array' })
    await viewer.load(bytes, { type: 'docx' })
    const titles: string[] = []
    const walk = (list: OutlineItem[]): void => list.forEach((i) => (titles.push(`${i.level}:${i.title}`), walk(i.children)))
    walk(await viewer.getOutline())
    // The custom style has no definition left to map, so only Heading 1-3 remain.
    expect(titles).toEqual(['1:Overview', '2:Background', '1:Method', '2:Details', '3:Deep dive', '1:Results'])
  })

  it('goes to the heading: page switch plus the element in view', async () => {
    const { viewer, stage } = mount('paged')
    await viewer.load(headingsDocxUrl)
    const items = await viewer.getOutline()
    await viewer.goToOutlineItem(items[1]!.children[0]!.children[0]!) // Deep dive
    expect(viewer.getPage()).toBe(2)
    const heading = [...stage.querySelectorAll('p')].find((p) => p.textContent === 'Deep dive')!
    const r = heading.getBoundingClientRect()
    const s = stage.getBoundingClientRect()
    expect(r.top).toBeGreaterThanOrEqual(s.top - 1)
    expect(r.bottom).toBeLessThanOrEqual(s.bottom + 1)
  })
})

describe('markdown outline (marked)', () => {
  it('lists h1-h6 nested by level', async () => {
    const { viewer } = mount()
    const md = '# Guide\n\nintro\n\n## Install\n\n### From npm\n\n## Use\n\n###### Tiny\n\n# Appendix\n'
    await viewer.load(new TextEncoder().encode(md), { type: 'markdown' })
    expect(viewer.getState().capabilities.outline).toBe(true)
    const items = await viewer.getOutline()
    expect(shape(items)).toEqual([
      {
        title: 'Guide',
        level: 1,
        page: 1,
        url: undefined,
        children: [
          {
            title: 'Install',
            level: 2,
            page: 1,
            url: undefined,
            children: [{ title: 'From npm', level: 3, page: 1, url: undefined, children: [] }],
          },
          {
            title: 'Use',
            level: 2,
            page: 1,
            url: undefined,
            children: [{ title: 'Tiny', level: 3, page: 1, url: undefined, children: [] }],
          },
        ],
      },
      { title: 'Appendix', level: 1, page: 1, url: undefined, children: [] },
    ])
  })

  it('scrolls the heading into view and marks the chosen entry current', async () => {
    const { viewer, stage, side } = mount()
    const filler = Array.from({ length: 60 }, (_, i) => `paragraph ${i}\n`).join('\n')
    await viewer.load(new TextEncoder().encode(`# Top\n\n${filler}\n## Far away\n\n${filler}`), { type: 'markdown' })
    createOutlineTree(viewer, { container: side })
    await until(() => side.querySelectorAll('[role="treeitem"]').length === 2)
    side.querySelector<HTMLElement>('[aria-label="Far away"] > .odv-ol-row')!.click()
    const h2 = stage.querySelector('h2')!
    await until(() => Math.abs(h2.getBoundingClientRect().top - stage.getBoundingClientRect().top) < 40)
    expect(side.querySelector('[aria-label="Far away"]')!.getAttribute('aria-current')).toBe('page')
  })

  it('has no outline for a document without headings', async () => {
    const { viewer } = mount()
    await viewer.load(new TextEncoder().encode('just text, no headings\n'), { type: 'markdown' })
    expect(viewer.getState().capabilities.outline).toBe(false)
  })
})

describe('pptx outline (slide titles)', () => {
  it('lists the title placeholders as a flat list on the right slides', async () => {
    const { viewer } = mount('paged')
    await viewer.load(titledPptxUrl)
    expect(viewer.getState().pageCount).toBe(4)
    const items = await viewer.getOutline()
    expect(shape(items)).toEqual([
      { title: 'Agenda', level: 1, page: 1, url: undefined, children: [] },
      { title: 'Market & growth', level: 1, page: 2, url: undefined, children: [] },
      { title: 'Wrap up', level: 1, page: 4, url: undefined, children: [] },
    ])
    await viewer.goToOutlineItem(items[2]!)
    expect(viewer.getPage()).toBe(4)
  })
})
