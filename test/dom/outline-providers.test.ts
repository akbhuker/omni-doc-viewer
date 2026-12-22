import { describe, it, expect, vi } from 'vitest'
import JSZip from 'jszip'
import { createDocxOutline } from '../../src/core/renderers/docx-outline'
import { createPdfOutlineProvider } from '../../src/core/renderers/pdf/outline'

const WORD_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const CLS = 'odv-docx-content'

async function docxBytes(styles: string | undefined): Promise<Uint8Array> {
  const zip = new JSZip()
  zip.file('word/document.xml', `<w:document xmlns:w="${WORD_NS}"><w:body/></w:document>`)
  if (styles) zip.file('word/styles.xml', `<w:styles xmlns:w="${WORD_NS}">${styles}</w:styles>`)
  return zip.generateAsync({ type: 'uint8array' })
}

/** Two sections shaped like docx-preview's output. */
function docxDom() {
  const wrapper = document.createElement('div')
  const html = (cls: string, text: string) => `<p class="${CLS} ${CLS}_${cls}">${text}</p>`
  wrapper.innerHTML = `
    <section><header>${html('heading1', 'Running header')}</header>
      ${html('heading1', ' Intro ')}${html('normal', 'body')}${html('heading2', 'Scope')}</section>
    <section>${html('heading2', 'Method')}${html('heading3', 'Detail')}${html('title-h', 'Fancy')}${html('heading1', 'Results')}</section>`
  const pages = Array.from(wrapper.querySelectorAll<HTMLElement>('section'))
  return { wrapper, pages }
}

describe('createDocxOutline', () => {
  it('nests headings by style, skips headers, and reports the containing section as the page', async () => {
    const { wrapper, pages } = docxDom()
    const bytes = await docxBytes(
      `<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style>
       <w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/></w:style>
       <w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/></w:style>
       <w:style w:type="paragraph" w:styleId="Title-H"><w:name w:val="Title H"/><w:pPr><w:outlineLvl w:val="1"/></w:pPr></w:style>`,
    )
    const outline = (await createDocxOutline(bytes, wrapper, pages, CLS))!
    const items = await outline.items()
    expect(items.map((i) => [i.title, i.page])).toEqual([
      ['Intro', 1],
      ['Results', 2],
    ])
    // The custom style has outline level 1 (an h2), so it nests like Heading2.
    const intro = items[0]!
    expect(intro.children.map((i) => [i.title, i.level, i.page])).toEqual([
      ['Scope', 2, 1],
      ['Method', 2, 2],
      ['Fancy', 2, 2],
    ])
    const method = intro.children[1]!
    expect(method.children.map((i) => [i.title, i.level])).toEqual([['Detail', 3]])
    const target = await outline.goTo(method)
    expect(target.page).toBe(2)
    expect(target.element?.textContent).toBe('Method')
  })

  it('falls back to the built-in heading names when styles.xml is unreadable', async () => {
    const { wrapper, pages } = docxDom()
    const outline = (await createDocxOutline(new Uint8Array([1, 2, 3]), wrapper, pages, CLS))!
    const titles: string[] = []
    const walk = (list: Awaited<ReturnType<typeof outline.items>>): void =>
      list.forEach((i) => (titles.push(i.title), walk(i.children)))
    walk(await outline.items())
    expect(titles).toEqual(['Intro', 'Scope', 'Method', 'Detail', 'Results'])
  })

  it('is undefined when the document has no headings', async () => {
    const wrapper = document.createElement('div')
    wrapper.innerHTML = `<section><p class="${CLS} ${CLS}_normal">just text</p></section>`
    const pages = Array.from(wrapper.querySelectorAll<HTMLElement>('section'))
    expect(await createDocxOutline(await docxBytes(undefined), wrapper, pages, CLS)).toBeUndefined()
  })
})

describe('createPdfOutlineProvider', () => {
  const refs = [1, 2, 3, 4].map((n) => ({ num: n, gen: 0 }))
  const pdf = {
    getDestination: vi.fn(async (name: string) => (name === 'sec' ? [refs[2], { name: 'XYZ' }, 0, 600, null] : null)),
    getPageIndex: vi.fn(async (r: { num: number }) => r.num - 1),
    getPage: vi.fn(async () => ({ view: [0, 0, 612, 792], cleanup() {} })),
  }
  const nodes = [
    {
      title: ' Chapter 1 ',
      dest: [refs[0], { name: 'XYZ' }, 0, 792, null],
      items: [
        { title: 'Named', dest: 'sec', items: [] },
        { title: 'Lost', dest: 'missing', items: [] },
      ],
    },
    { title: 'Site', url: 'https://example.com/', dest: null, items: [] },
    { title: 'Zoomed', dest: [refs[3], { name: 'FitH' }, 396], items: [] },
  ]
  const pages = [1, 2, 3, 4].map(() => {
    const p = document.createElement('div')
    document.body.appendChild(p)
    return p
  })

  it('resolves destinations to pages, keeps URLs, and leaves unresolved entries as labels', async () => {
    const provider = createPdfOutlineProvider({ pdf, nodes, pages, rotation: () => 0 })
    const items = await provider.items()
    expect(await provider.items()).toBe(items) // built once
    expect(items.map((i) => [i.title, i.level, i.page, i.url])).toEqual([
      ['Chapter 1', 1, 1, undefined],
      ['Site', 1, undefined, 'https://example.com/'],
      ['Zoomed', 1, 4, undefined],
    ])
    expect(items[0]!.children.map((i) => [i.title, i.level, i.page])).toEqual([
      ['Named', 2, 3],
      ['Lost', 2, undefined],
    ])
  })

  it('scrolls to a page, or to the y position through a transient anchor', async () => {
    const provider = createPdfOutlineProvider({ pdf, nodes, pages, rotation: () => 0 })
    const [chapter, , zoomed] = await provider.items()
    // y at the very top of the page: the page itself.
    expect(await provider.goTo(chapter!)).toEqual({ page: 1, element: pages[0] })

    const named = chapter!.children[0]!
    const t = await provider.goTo(named)
    expect(t.page).toBe(3)
    const anchor = t.element as HTMLElement
    expect(pages[2]!.contains(anchor)).toBe(true)
    expect(anchor.style.top).toContain('24.')

    const half = await provider.goTo(zoomed!) // FitH 396 on a 792pt page = halfway
    expect((half.element as HTMLElement).style.top).toContain('50.000%')
    expect(pages[2]!.contains(anchor)).toBe(false) // the previous anchor was removed
  })

  it('ignores y for rotated viewing and rejects entries without a destination', async () => {
    const provider = createPdfOutlineProvider({ pdf, nodes, pages, rotation: () => 90 })
    const [, site, zoomed] = await provider.items()
    expect(await provider.goTo(zoomed!)).toEqual({ page: 4, element: pages[3] })
    await expect(provider.goTo(site!)).rejects.toThrow()
  })
})

describe('createPdfOutlineProvider on pages with their own /Rotate', () => {
  const ref = { num: 1, gen: 0 }
  const page = document.createElement('div')
  document.body.appendChild(page)
  // XYZ at x = 153 (a quarter across), y = 198 (a quarter up) on a 612 x 792 page.
  const nodes = [{ title: 'Spot', dest: [ref, { name: 'XYZ' }, 153, 198, null], items: [] }]
  const open = async (own: number, user: number) => {
    const pdf = {
      getDestination: vi.fn(),
      getPageIndex: vi.fn(async () => 0),
      getPage: vi.fn(async () => ({ view: [0, 0, 612, 792], rotate: own, cleanup() {} })),
    }
    const provider = createPdfOutlineProvider({ pdf, nodes, pages: [page], rotation: () => user })
    const [spot] = await provider.items()
    const t = await provider.goTo(spot!)
    return (t.element as HTMLElement).style.top
  }

  it('measures the height down the page as it is shown', async () => {
    expect(await open(0, 0)).toContain('75.000%') // 198 up from the bottom of 792 = three quarters down
    expect(await open(180, 0)).toContain('25.000%')
    expect(await open(90, 0)).toContain('25.000%') // sideways: PDF x is now the vertical axis
    expect(await open(270, 0)).toContain('75.000%')
  })

  it('adds the user rotation to the page own', async () => {
    expect(await open(90, 90)).toContain('25.000%') // 180 in all
    expect(await open(0, 90)).toContain('25.000%')
    expect(await open(270, 90)).toContain('75.000%') // 0 in all
  })
})
