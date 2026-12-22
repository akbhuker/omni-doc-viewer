import { describe, it, expect } from 'vitest'
import { createDomOutline } from '../../src/core/outline'
import { headingStyleLevels } from '../../src/core/renderers/docx-outline'
import { slideTitle } from '../../src/core/renderers/pptx/titles'
import { resolveDestination } from '../../src/core/renderers/pdf/links'

const el = (name: string) => ({ name }) as unknown as Element
const entry = (title: string, level: number, page = 1) => ({ title, level, page, element: el(title) })

describe('createDomOutline', () => {
  it('nests by level and numbers depth from 1', async () => {
    const p = createDomOutline([
      entry('A', 1),
      entry('A.1', 2),
      entry('A.1.a', 3),
      entry('A.2', 2),
      entry('B', 1, 2),
      entry('B.1', 2, 2),
    ])!
    const items = await p.items()
    expect(items.map((i) => i.title)).toEqual(['A', 'B'])
    expect(items[0]!.children.map((i) => i.title)).toEqual(['A.1', 'A.2'])
    expect(items[0]!.children[0]!.children[0]).toMatchObject({ title: 'A.1.a', level: 3, children: [] })
    expect(items[1]!.children[0]).toMatchObject({ title: 'B.1', level: 2, page: 2 })
  })

  it('copes with skipped and out-of-order levels', async () => {
    const items = await createDomOutline([entry('h2 first', 2), entry('h1', 1), entry('h3 under h1', 3)])!.items()
    expect(items.map((i) => i.title)).toEqual(['h2 first', 'h1'])
    expect(items[1]!.children[0]).toMatchObject({ title: 'h3 under h1', level: 2 })
  })

  it('is undefined when there is nothing to list', () => {
    expect(createDomOutline([])).toBeUndefined()
    expect(createDomOutline([entry('', 1)])).toBeUndefined()
  })

  it('goTo returns the page and element of the same item objects', async () => {
    const p = createDomOutline([entry('A', 1, 4)])!
    const [a] = await p.items()
    expect(await p.goTo(a!)).toEqual({ page: 4, element: el('A') })
    expect(await p.goTo({ title: 'copy', level: 1, page: 2, children: [] })).toEqual({ page: 2 })
    await expect(p.goTo({ title: 'x', level: 1, children: [] })).rejects.toThrow()
  })
})

describe('headingStyleLevels', () => {
  const styles = (body: string) =>
    `<?xml version="1.0"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">${body}</w:styles>`

  it('maps heading styles by name and by outline level, following basedOn', () => {
    const map = headingStyleLevels(
      styles(`
      <w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:pPr><w:outlineLvl w:val="0"/></w:pPr></w:style>
      <w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/></w:style>
      <w:style w:type="paragraph" w:styleId="berschrift3"><w:name w:val="heading 3"/></w:style>
      <w:style w:type="paragraph" w:styleId="Fancy"><w:name w:val="Fancy Title"/><w:basedOn w:val="Heading2"/></w:style>
      <w:style w:type="paragraph" w:styleId="Chapter"><w:name w:val="Chapter"/><w:pPr><w:outlineLvl w:val="1"/></w:pPr></w:style>
      <w:style w:type="paragraph" w:styleId="Body"><w:name w:val="Body Text"/><w:pPr><w:outlineLvl w:val="9"/></w:pPr></w:style>
      <w:style w:type="paragraph" w:styleId="Normal" w:default="1"><w:name w:val="Normal"/></w:style>
      <w:style w:type="character" w:styleId="Heading1Char"><w:name w:val="heading 1 char"/></w:style>
      <w:style w:type="paragraph" w:styleId="My Style.1"><w:name w:val="My Style"/><w:pPr><w:outlineLvl w:val="2"/></w:pPr></w:style>`),
    )
    expect(Object.fromEntries(map)).toEqual({
      heading1: 1,
      heading2: 2,
      berschrift3: 3,
      fancy: 2,
      chapter: 2,
      'my-style-1': 3, // class names are escaped the way docx-preview does
    })
  })

  it('is empty for a document without styles', () => {
    expect(headingStyleLevels('<w:styles/>').size).toBe(0)
  })
})

describe('slideTitle', () => {
  const sp = (ph: string, text: string) =>
    `<p:sp><p:nvSpPr><p:cNvPr id="2" name="x"/><p:cNvSpPr/><p:nvPr>${ph}</p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/>${text}</p:txBody></p:sp>`
  const para = (...runs: string[]) => `<a:p><a:pPr algn="l"/>${runs.map((r) => `<a:r><a:rPr lang="en-US"/><a:t>${r}</a:t></a:r>`).join('')}</a:p>`

  it('reads the title or ctrTitle placeholder, ignoring other shapes', () => {
    const xml = `<p:sld><p:cSld><p:spTree>${sp('<p:ph type="body" idx="1"/>', para('Body text'))}${sp('<p:ph type="title"/>', para('Q3 ', 'Results &amp; outlook'))}</p:spTree></p:cSld></p:sld>`
    expect(slideTitle(xml)).toBe('Q3 Results & outlook')
    expect(slideTitle(`<p:sld>${sp('<p:ph type="ctrTitle"/>', para('Welcome'))}</p:sld>`)).toBe('Welcome')
  })

  it('joins paragraphs and line breaks with spaces', () => {
    const xml = sp('<p:ph type="title"/>', `${para('Line one')}<a:p><a:r><a:t>Two</a:t></a:r><a:br><a:rPr/></a:br><a:r><a:t>after</a:t></a:r></a:p>`)
    expect(slideTitle(xml)).toBe('Line one Two after')
  })

  it('is undefined without a title placeholder or text', () => {
    expect(slideTitle(`<p:sld>${sp('', para('Just a text box'))}</p:sld>`)).toBeUndefined()
    expect(slideTitle(`<p:sld>${sp('<p:ph type="title"/>', '<a:p><a:endParaRPr/></a:p>')}</p:sld>`)).toBeUndefined()
    expect(slideTitle('')).toBeUndefined()
  })
})

describe('resolveDestination', () => {
  const ref = { num: 7, gen: 0 }
  const pdf = {
    getDestination: async (name: string) => (name === 'chap' ? [ref, { name: 'XYZ' }, 0, 700, null] : null),
    getPageIndex: async (r: unknown) => {
      if (r === ref) return 2
      throw new Error('bad ref')
    },
  }

  it('resolves explicit, named, numeric and y-bearing destinations', async () => {
    expect(await resolveDestination(pdf, [ref, { name: 'Fit' }])).toEqual({ page: 3, x: undefined, y: undefined })
    expect(await resolveDestination(pdf, 'chap')).toEqual({ page: 3, x: 0, y: 700 })
    expect(await resolveDestination(pdf, [4, { name: 'FitH' }, 500])).toEqual({ page: 5, x: undefined, y: 500 })
    expect(await resolveDestination(pdf, [ref, { name: 'FitR' }, 0, 0, 10, 300])).toEqual({ page: 3, x: 0, y: 300 })
    expect(await resolveDestination(pdf, [ref, { name: 'XYZ' }, 0, null, null])).toEqual({ page: 3, x: 0, y: undefined })
  })

  it('is undefined for missing names, bad refs and non-destinations', async () => {
    expect(await resolveDestination(pdf, 'nope')).toBeUndefined()
    expect(await resolveDestination(pdf, [{ num: 1, gen: 0 }, { name: 'Fit' }])).toBeUndefined()
    expect(await resolveDestination(pdf, null)).toBeUndefined()
    expect(await resolveDestination(pdf, [])).toBeUndefined()
    expect(await resolveDestination({ getDestination: async () => Promise.reject(new Error('x')) }, 'a')).toBeUndefined()
  })
})
