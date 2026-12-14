import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { renderDocument } from '../../src/core/render'
import { EPUB_LIMITS } from '../../src/core/renderers/epub'
import type { OutlineItem, RenderResult } from '../../src/core/types'
import { makeEpub, navDocument, ncxDocument } from '../helpers/epub-fixtures'

// happy-dom can't run DOMPurify; these tests are about the outline, so chapters pass through unchanged
// (the real sanitizer is exercised by the browser tests).
vi.mock('../../src/core/sanitize', () => ({
  loadSanitizer: async () => ({
    sanitize: (body: Element) => {
      const fragment = document.createDocumentFragment()
      for (const child of Array.from(body.childNodes)) fragment.appendChild(document.importNode(child, true))
      return fragment
    },
  }),
}))

let container: HTMLDivElement
let result: RenderResult | undefined
beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
})
afterEach(() => {
  result?.destroy()
  result = undefined
  container.remove()
})

const open = async (bytes: Uint8Array) => {
  result = await renderDocument({ container, source: new File([bytes.slice()], 'book.epub') })
  return result
}
const shape = (items: OutlineItem[]): unknown[] =>
  items.map((i) => ({ title: i.title, level: i.level, page: i.page, url: i.url, children: shape(i.children) }))

const CHAPTERS = [
  { path: 'OEBPS/text/c1.xhtml', xhtml: '<h1 id="top">One</h1><p>first</p><h2 id="sec">Section</h2><p>x</p>' },
  { path: 'OEBPS/text/c2.xhtml', xhtml: '<h1>Two</h1><p id="deep">second</p>' },
  { path: 'OEBPS/text/notes.xhtml', xhtml: '<p>notes</p>', linear: false },
]

describe('epub outline from the EPUB 3 nav document', () => {
  it('nests ol/li/a, keeps span labels, resolves relative hrefs and fragments', async () => {
    const nav = navDocument(`
      <h1>Contents</h1>
      <ol>
        <li><a href="text/c1.xhtml">  Chapter
           One </a>
          <ol>
            <li><a href="text/c1.xhtml#sec">Section</a></li>
            <li><a href="text/c1.xhtml#missing-id">No such anchor</a></li>
          </ol>
        </li>
        <li><span>Part label</span>
          <ol><li><a href="text/c2.xhtml#deep">Deep</a></li></ol>
        </li>
        <li><a href="text/c2.xhtml">Chapter <em>Two</em></a></li>
      </ol>`)
    const r = await open(await makeEpub({ chapters: CHAPTERS, navXml: nav }))
    const items = await r.outline!.items()
    expect(shape(items)).toEqual([
      {
        title: 'Chapter One',
        level: 1,
        page: 1,
        url: undefined,
        children: [
          { title: 'Section', level: 2, page: 1, url: undefined, children: [] },
          { title: 'No such anchor', level: 2, page: 1, url: undefined, children: [] },
        ],
      },
      { title: 'Part label', level: 1, page: undefined, url: undefined, children: [{ title: 'Deep', level: 2, page: 2, url: undefined, children: [] }] },
      { title: 'Chapter Two', level: 1, page: 2, url: undefined, children: [] },
    ])
    // Same objects every time, so they can be handed back to goTo.
    expect(await r.outline!.items()).toBe(items)
  })

  it('goTo returns the page and the namespaced anchor element, or the page when the anchor is gone', async () => {
    const nav = navDocument(
      `<ol><li><a href="text/c1.xhtml#sec">Section</a></li><li><a href="text/c2.xhtml#deep">Deep</a></li><li><a href="text/c1.xhtml#gone">Gone</a></li><li><a href="text/c2.xhtml">Two</a></li></ol>`,
    )
    const r = await open(await makeEpub({ chapters: CHAPTERS, navXml: nav }))
    const [sec, deep, gone, two] = await r.outline!.items()
    const a = await r.outline!.goTo(sec!)
    expect(a.page).toBe(1)
    expect(a.element).toBe(r.pages![0]!.querySelector('h2'))
    expect(a.element!.id).toBe(`${r.pages![0]!.id}-sec`)
    const b = await r.outline!.goTo(deep!)
    expect(b.page).toBe(2)
    expect(b.element!.textContent).toBe('second')
    expect((await r.outline!.goTo(gone!)).element).toBe(r.pages![0])
    expect(await r.outline!.goTo(two!)).toEqual({ page: 2, element: r.pages![1] })
  })

  it('prefers <nav epub:type="toc"> over other navs, and falls back to the first nav with a list', async () => {
    const both = `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body>
      <nav epub:type="landmarks"><ol><li><a href="text/c2.xhtml">Landmark</a></li></ol></nav>
      <nav epub:type="toc"><ol><li><a href="text/c1.xhtml">Real toc</a></li></ol></nav></body></html>`
    let r = await open(await makeEpub({ chapters: CHAPTERS, navXml: both }))
    expect((await r.outline!.items()).map((i) => i.title)).toEqual(['Real toc'])
    r.destroy()

    const noType = `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><body><nav><p>x</p></nav>
      <nav><ol><li><a href="text/c2.xhtml">Only list</a></li></ol></nav></body></html>`
    r = await open(await makeEpub({ chapters: CHAPTERS, navXml: noType }))
    expect((await r.outline!.items()).map((i) => i.title)).toEqual(['Only list'])
  })

  it('parses a nav document that is not well-formed XML as HTML', async () => {
    const html = `<html><body><nav epub:type="toc"><ol><li><a href="text/c1.xhtml">Loose &nbsp; one<br></a></li></ol></nav></body></html>`
    const r = await open(await makeEpub({ chapters: CHAPTERS, navXml: html }))
    expect((await r.outline!.items()).map((i) => [i.title, i.page])).toEqual([['Loose one', 1]])
  })

  it('refuses traversal and ignores external links; missing and non-linear chapters become labels', async () => {
    const nav = navDocument(`<ol>
      <li><a href="../../secret.xhtml">Traversal</a></li>
      <li><a href="%2e%2e/%2e%2e/secret.xhtml">Encoded traversal</a></li>
      <li><a href="https://example.com/x">External</a></li>
      <li><a href="javascript:alert(1)">Script</a></li>
      <li><a href="text/nope.xhtml">Missing</a></li>
      <li><a href="text/notes.xhtml">Non linear</a></li>
      <li><a href="text/c1.xhtml">Good</a></li>
    </ol>`)
    const r = await open(await makeEpub({ chapters: CHAPTERS, navXml: nav }))
    const items = await r.outline!.items()
    expect(shape(items)).toEqual([
      ...['Traversal', 'Encoded traversal', 'External', 'Script', 'Missing', 'Non linear'].map((title) => ({ title, level: 1, page: undefined, url: undefined, children: [] })),
      { title: 'Good', level: 1, page: 1, url: undefined, children: [] },
    ])
    await expect(r.outline!.goTo(items[0]!)).rejects.toThrow()
  })

  it('resolves percent-encoded hrefs and fragments, and honours a nav stored outside the content dir', async () => {
    const chapters = [{ path: 'OEBPS/my chapter.xhtml', xhtml: '<h1 id="a b">Hi</h1>' }]
    const nav = navDocument(`<ol><li><a href="../my%20chapter.xhtml#a%20b">Hi</a></li></ol>`)
    const r = await open(await makeEpub({ chapters, navXml: nav, navPath: 'OEBPS/nav/toc.xhtml' }))
    const [hi] = await r.outline!.items()
    expect(hi!.page).toBe(1)
    expect((await r.outline!.goTo(hi!)).element).toBe(r.pages![0]!.querySelector('h1'))
  })

  it('titles are plain text: markup in the nav never reaches the page', async () => {
    const nav = navDocument(`<ol><li><a href="text/c1.xhtml">&lt;img src=x onerror=alert(1)&gt; <b>bold</b></a></li></ol>`)
    const r = await open(await makeEpub({ chapters: CHAPTERS, navXml: nav }))
    const [item] = await r.outline!.items()
    expect(item!.title).toBe('<img src=x onerror=alert(1)> bold')
    expect(container.querySelector('img')).toBeNull()
    expect(container.textContent).not.toContain('Contents')
  })

  it('caps depth and the number of entries', { timeout: 30_000 }, async () => {
    let deep = '<a href="text/c1.xhtml">leaf</a>'
    for (let i = 0; i < 40; i++) deep = `<a href="text/c1.xhtml">L${i}</a><ol><li>${deep}</li></ol>`
    let r = await open(await makeEpub({ chapters: CHAPTERS, navXml: navDocument(`<ol><li>${deep}</li></ol>`) }))
    let depth = 0
    for (let list = await r.outline!.items(); list.length; list = list[0]!.children) depth++
    expect(depth).toBeGreaterThan(3)
    expect(depth).toBeLessThanOrEqual(10)
    r.destroy()

    const many = Array.from({ length: 6000 }, (_, i) => `<li><a href="text/c1.xhtml">E${i}</a></li>`).join('')
    r = await open(await makeEpub({ chapters: CHAPTERS, navXml: navDocument(`<ol>${many}</ol>`) }))
    const total = (await r.outline!.items()).length
    expect(total).toBeGreaterThan(100)
    expect(total).toBeLessThanOrEqual(5000)
  })

  it('reads the nav through the size budget', async () => {
    const saved = { ...EPUB_LIMITS }
    try {
      const nav = navDocument(`<!--${'x'.repeat(100_000)}--><ol><li><a href="text/c1.xhtml">Nav entry</a></li></ol>`)
      const bytes = await makeEpub({ chapters: CHAPTERS, navXml: nav })
      let r = await open(bytes)
      expect((await r.outline!.items()).map((i) => i.title)).toEqual(['Nav entry'])
      r.destroy()
      // Room for the package and the chapters, not for the nav as well: the book falls back to its headings.
      EPUB_LIMITS.totalBytes = 50_000
      r = await open(bytes)
      expect((await r.outline!.items()).map((i) => i.title)).toEqual(['One', 'Two'])
    } finally {
      Object.assign(EPUB_LIMITS, saved)
    }
  })
})

describe('epub outline from the EPUB 2 NCX', () => {
  const ncx = ncxDocument(`
    <navPoint id="n1" playOrder="1"><navLabel><text> Chapter
       One </text></navLabel><content src="text/c1.xhtml"/>
      <navPoint id="n2" playOrder="2"><navLabel><text>Section</text></navLabel><content src="text/c1.xhtml#sec"/></navPoint>
    </navPoint>
    <navPoint id="n3" playOrder="3"><navLabel><text>Two</text></navLabel><content src="text/c2.xhtml#deep"/></navPoint>
    <navPoint id="n4" playOrder="4"><navLabel><text>Outside</text></navLabel><content src="../../x.xhtml"/></navPoint>
    <navPoint id="n5" playOrder="5"><navLabel><text>Web</text></navLabel><content src="http://example.com/"/></navPoint>`)

  it('reads nested navPoints when there is no nav document', async () => {
    const r = await open(await makeEpub({ chapters: CHAPTERS, ncxXml: ncx }))
    const items = await r.outline!.items()
    expect(shape(items)).toEqual([
      { title: 'Chapter One', level: 1, page: 1, url: undefined, children: [{ title: 'Section', level: 2, page: 1, url: undefined, children: [] }] },
      { title: 'Two', level: 1, page: 2, url: undefined, children: [] },
      { title: 'Outside', level: 1, page: undefined, url: undefined, children: [] },
      { title: 'Web', level: 1, page: undefined, url: undefined, children: [] },
    ])
    const target = await r.outline!.goTo(items[0]!.children[0]!)
    expect(target).toEqual({ page: 1, element: r.pages![0]!.querySelector('h2') })
  })

  it('prefers the nav document over the NCX', async () => {
    const nav = navDocument(`<ol><li><a href="text/c2.xhtml">From nav</a></li></ol>`)
    const r = await open(await makeEpub({ chapters: CHAPTERS, ncxXml: ncx, navXml: nav }))
    expect((await r.outline!.items()).map((i) => i.title)).toEqual(['From nav'])
  })

  it('falls back to the NCX when the nav has no usable entries', async () => {
    const r = await open(await makeEpub({ chapters: CHAPTERS, ncxXml: ncx, navXml: navDocument('<p>nothing</p>') }))
    expect((await r.outline!.items())[0]!.title).toBe('Chapter One')
  })
})

describe('epub outline without a table of contents', () => {
  it('falls back to h1/h2 headings of the rendered pages', async () => {
    const r = await open(await makeEpub({ chapters: CHAPTERS }))
    const items = await r.outline!.items()
    expect(shape(items)).toEqual([
      { title: 'One', level: 1, page: 1, url: undefined, children: [{ title: 'Section', level: 2, page: 1, url: undefined, children: [] }] },
      { title: 'Two', level: 1, page: 2, url: undefined, children: [] },
    ])
    expect((await r.outline!.goTo(items[0]!.children[0]!)).element).toBe(r.pages![0]!.querySelector('h2'))
  })

  it('has no outline when the book has neither a toc nor headings', async () => {
    const r = await open(await makeEpub({ chapters: [{ path: 'OEBPS/c1.xhtml', xhtml: '<p>plain</p><h3>too deep</h3>' }] }))
    expect(r.outline).toBeUndefined()
  })

  it('ignores a toc whose entries all point nowhere and uses the headings instead', async () => {
    const nav = navDocument(`<ol><li><a href="gone.xhtml">Gone</a></li></ol>`)
    const r = await open(await makeEpub({ chapters: CHAPTERS, navXml: nav }))
    expect((await r.outline!.items()).map((i) => i.title)).toEqual(['One', 'Two'])
  })

  it('survives a corrupt nav and NCX', async () => {
    const r = await open(await makeEpub({ chapters: CHAPTERS, navXml: '<<<not xml', ncxXml: '\u0000\u0001garbage' }))
    expect((await r.outline!.items()).map((i) => i.title)).toEqual(['One', 'Two'])
  })
})
