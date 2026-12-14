/**
 * Real Chrome + real DOMPurify: the EPUB table of contents in the outline sidebar (<DocViewer outline>) jumps to
 * anchors in later chapters, in paged and continuous mode.
 */
import { describe, it, expect, afterEach } from 'vitest'
import { createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { DocViewer, type ViewerHandle } from '../../src/react'
import { makeEpub, navDocument, ncxDocument } from '../helpers/epub-fixtures'

let root: HTMLDivElement | undefined
let reactRoot: Root | undefined
afterEach(() => {
  reactRoot?.unmount()
  reactRoot = undefined
  root?.remove()
  root = undefined
})

async function until(cond: () => boolean, timeout = 15_000): Promise<void> {
  const start = performance.now()
  while (!cond()) {
    if (performance.now() - start > timeout) throw new Error('timeout')
    await new Promise((r) => setTimeout(r, 40))
  }
}

const filler = (n: number) => Array.from({ length: n }, (_, i) => `<p>Filler paragraph ${i} of some prose that fills the page.</p>`).join('')
const CHAPTERS = [
  { path: 'OEBPS/text/c1.xhtml', xhtml: `<h1>Intro</h1>${filler(5)}` },
  { path: 'OEBPS/text/c2.xhtml', xhtml: `<h1>Middle</h1>${filler(5)}` },
  { path: 'OEBPS/text/c3.xhtml', xhtml: `<h1>End</h1>${filler(40)}<h2 id="deep-sec">Deep section</h2>${filler(25)}<p id="last">last paragraph</p>` },
]
const NAV = navDocument(`<ol>
  <li><a href="text/c1.xhtml">Introduction</a></li>
  <li><span>Part II</span><ol>
    <li><a href="text/c2.xhtml">The middle</a></li>
    <li><a href="text/c3.xhtml#deep-sec">Deep dive</a></li>
  </ol></li>
  <li><a href="text/c3.xhtml#last">The last paragraph</a></li>
</ol>`)
const NCX = ncxDocument(`
  <navPoint id="a"><navLabel><text>Introduction</text></navLabel><content src="text/c1.xhtml"/></navPoint>
  <navPoint id="b"><navLabel><text>Part II</text></navLabel><content src="text/c2.xhtml"/>
    <navPoint id="c"><navLabel><text>Deep dive</text></navLabel><content src="text/c3.xhtml#deep-sec"/></navPoint></navPoint>`)

async function mount(bytes: Uint8Array, mode: 'paged' | 'continuous'): Promise<{ el: HTMLElement; handle: ViewerHandle }> {
  root = document.createElement('div')
  document.body.appendChild(root)
  reactRoot = createRoot(root)
  let handle: ViewerHandle | null = null
  reactRoot.render(
    createElement(DocViewer, {
      ref: (h: ViewerHandle | null) => (handle = h),
      source: new File([bytes.slice()], 'book.epub'),
      pagination: true,
      initialViewMode: mode,
      outline: { defaultOpen: true },
      height: 500,
    }),
  )
  await until(() => handle?.getState().status === 'loaded')
  const el = handle!.getElement()!
  await until(() => el.querySelector('[role="treeitem"]') !== null)
  return { el, handle: handle! }
}

const titles = (el: HTMLElement) => Array.from(el.querySelectorAll('[role="treeitem"]')).map((i) => i.getAttribute('aria-label'))

/** The scrolling element that holds the pages, and where `target` sits relative to its top edge. */
function offsetFromTop(el: HTMLElement, target: Element): number {
  const scroller = el.querySelector<HTMLElement>('.odv-pg-body')!
  return target.getBoundingClientRect().top - scroller.getBoundingClientRect().top
}

describe.each(['paged', 'continuous'] as const)('epub outline sidebar (%s)', (mode) => {
  it('lists the nav document and jumps to anchors in later chapters', async () => {
    const { el, handle } = await mount(await makeEpub({ chapters: CHAPTERS, navXml: NAV }), mode)
    expect(handle.getState().capabilities.outline).toBe(true)
    expect(titles(el)).toEqual(['Introduction', 'Part II', 'The middle', 'Deep dive', 'The last paragraph'])
    const { userEvent } = await import('vitest/browser')

    const row = (label: string) => el.querySelector<HTMLElement>(`[role="treeitem"][aria-label="${label}"] > .odv-ol-row`)!
    const pages = Array.from(el.querySelectorAll<HTMLElement>('.odv-epub-page'))
    expect(pages).toHaveLength(3)

    await userEvent.click(row('Deep dive'))
    await until(() => handle.getState().page === 3)
    const h2 = pages[2]!.querySelector('h2')!
    expect(h2.id).toBe(`${pages[2]!.id}-deep-sec`)
    await until(() => Math.abs(offsetFromTop(el, h2)) < 60)

    await userEvent.click(row('The middle'))
    await until(() => handle.getState().page === 2)
    await until(() => Math.abs(offsetFromTop(el, pages[1]!)) < 60)

    await userEvent.click(row('The last paragraph'))
    await until(() => handle.getState().page === 3)
    const last = pages[2]!.querySelector('p:last-child')!
    expect(last.textContent).toBe('last paragraph')
    // The very end of the book can't be scrolled to the top edge: it just has to be in view.
    const scroller = el.querySelector<HTMLElement>('.odv-pg-body')!
    await until(() => {
      const r = last.getBoundingClientRect()
      const s = scroller.getBoundingClientRect()
      return r.top >= s.top - 1 && r.bottom <= s.bottom + 1
    })

    // A label (no destination) does nothing.
    const before = handle.getState().page
    await userEvent.click(row('Part II'))
    await new Promise((r) => setTimeout(r, 200))
    expect(handle.getState().page).toBe(before)
  })

  it('uses the NCX of an EPUB 2 book', async () => {
    const { el, handle } = await mount(await makeEpub({ chapters: CHAPTERS, ncxXml: NCX }), mode)
    expect(titles(el)).toEqual(['Introduction', 'Part II', 'Deep dive'])
    const { userEvent } = await import('vitest/browser')
    await userEvent.click(el.querySelector<HTMLElement>('[role="treeitem"][aria-label="Deep dive"] > .odv-ol-row')!)
    await until(() => handle.getState().page === 3)
    const h2 = el.querySelector('.odv-epub-page:nth-of-type(3) h2')!
    await until(() => Math.abs(offsetFromTop(el, h2)) < 60)
  })

  it('falls back to the chapter headings when the book has no table of contents', async () => {
    const { el } = await mount(await makeEpub({ chapters: CHAPTERS }), mode)
    expect(titles(el)).toEqual(['Intro', 'Middle', 'End', 'Deep section'])
  })
})
