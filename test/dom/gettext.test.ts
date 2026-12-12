import { describe, it, expect, vi } from 'vitest'
import { renderDocument } from '../../src/core/render'
import { createViewer } from '../../src/core/viewer/controller'
import { domText, pdfItemsText, rowsToTsv } from '../../src/core/text-extract'
import { makeWorkbook } from '../helpers/xlsx-fixtures'

function mount(): HTMLDivElement {
  const el = document.createElement('div')
  Object.defineProperty(el, 'clientHeight', { value: 400, configurable: true })
  document.body.appendChild(el)
  return el
}
const html = (s: string): HTMLElement => {
  const el = document.createElement('div')
  el.innerHTML = s
  return el
}
const enc = (s: string) => new TextEncoder().encode(s)

describe('domText', () => {
  it('breaks lines at blocks and <br>, collapses whitespace', () => {
    expect(domText(html('<h1>Title</h1><p>One  two\n three<br>four</p><div>five <b>six</b></div>'))).toBe(
      'Title\nOne two three\nfour\nfive six',
    )
  })

  it('separates table cells with tabs and rows with newlines', () => {
    const t = '<table><tr><th>A</th><th>B</th><th></th></tr><tr><td>1</td><td>2</td><td>3</td></tr></table>'
    expect(domText(html(t))).toBe('A\tB\t\n1\t2\t3')
  })

  it('keeps whitespace in <pre> and in white-space:pre spans', () => {
    expect(domText(html('<pre>a\n  b</pre><p><span style="white-space:pre">x   y</span></p>'))).toBe('a\n  b\nx   y')
  })

  it('skips scripts, styles, hidden descendants and watermark overlays, but not a display:none root', () => {
    const root = html('<style>p{}</style><script>evil()</script><p hidden>no</p><p style="display:none">no</p><div data-odv-watermark>WM</div><p>yes</p>')
    root.style.display = 'none'
    expect(domText(root)).toBe('yes')
  })

  it('works on an inert parsed document body, ignoring the head', () => {
    const doc = new DOMParser().parseFromString('<title>T</title><body><p>Hi</p><p>there</p></body>', 'text/html')
    expect(domText(doc.body)).toBe('Hi\nthere')
  })
})

describe('pdfItemsText', () => {
  const item = (str: string, x: number, y: number, width = str.length * 5, extra: object = {}) => ({
    str,
    width,
    height: 10,
    transform: [10, 0, 0, 10, x, y],
    ...extra,
  })

  it('starts a new line when the baseline moves and spaces words that are apart', () => {
    const items = [item('Hello', 0, 100), item('world', 40, 100), item('Next', 0, 80), item('line', 22, 80)]
    expect(pdfItemsText(items)).toBe('Hello world\nNext line')
  })

  it('does not insert a space inside a word split into pieces', () => {
    expect(pdfItemsText([item('Hel', 0, 100), item('lo', 15, 100)])).toBe('Hello')
  })

  it('honours hasEOL without doubling the newline and skips marked-content items', () => {
    const items = [item('a', 0, 100, 5, { hasEOL: true }), { type: 'beginMarkedContent' } as any, item('b', 0, 80)]
    expect(pdfItemsText(items)).toBe('a\nb')
  })
})

describe('rowsToTsv', () => {
  it('flattens tabs and newlines in cells and pads short rows', () => {
    expect(rowsToTsv([['a\tb', 'c\nd'], ['x']], 3)).toBe('a b\tc d\t\nx\t\t')
  })
})

describe('getText: renderers (happy-dom)', () => {
  it('text: the decoded file, line endings normalized, only page 1', async () => {
    const r = await renderDocument({ container: mount(), source: enc('one\r\ntwo\n'), type: 'text' })
    expect(await r.getText!()).toBe('one\ntwo\n')
    expect(await r.getText!(1)).toBe('one\ntwo\n')
    expect(await r.getText!(2)).toBe('')
    r.destroy()
  })

  it('code and JSON: from the data, no line numbers, JSON pretty-printed as displayed', async () => {
    const c = mount()
    const code = await renderDocument({ container: c, source: new File(['const a = 1\n  return a\n'], 'x.ts') })
    expect(await code.getText!()).toBe('const a = 1\n  return a')
    code.destroy()
    const json = await renderDocument({ container: mount(), source: enc('{"a":[1,2]}'), type: 'json' })
    expect(await json.getText!()).toBe('{\n  "a": [\n    1,\n    2\n  ]\n}')
    json.destroy()
  })

  it('csv: the whole table as TSV, not the virtualized window', async () => {
    const lines = ['id,name', ...Array.from({ length: 3000 }, (_, i) => `${i},n${i}`)]
    const container = mount()
    const r = await renderDocument({ container, source: enc(lines.join('\n')), type: 'csv' })
    const text = await r.getText!()
    expect(container.querySelectorAll('tbody tr[data-row]').length).toBeLessThan(200)
    const rows = text.split('\n')
    expect(rows).toHaveLength(3001)
    expect(rows[0]).toBe('id\tname')
    expect(rows[3000]).toBe('2999\tn2999')
    expect(await r.getText!(2)).toBe('')
    r.destroy()
  })

  const rows = [
    ['a1', 'b1', 'c1'],
    ['a2', 'b2', 'c2'],
    ['a3', 'b3', 'c3'],
  ]

  it('xlsx: a page is a sheet; hidden rows and columns are left out', async () => {
    const bytes = makeWorkbook([
      { name: 'One', rows, hiddenCols: [1], hiddenRows: [1] },
      { name: 'Two', rows: [['x', 'y']] },
    ])
    const r = await renderDocument({ container: mount(), source: bytes, type: 'xlsx' })
    expect(await r.getText!(1)).toBe('a1\tc1\na3\tc3')
    expect(await r.getText!(2)).toBe('x\ty')
    expect(await r.getText!(3)).toBe('')
    r.destroy()
  })

  it('xlsx: the whole workbook lists each sheet under its name, and showHiddenCells restores cells', async () => {
    const bytes = makeWorkbook([
      { name: 'One', rows, hiddenCols: [1] },
      { name: 'Two', rows: [['x']] },
      { name: 'Secret', rows: [['nope']], hidden: 1 },
    ])
    const r = await renderDocument({ container: mount(), source: bytes, type: 'xlsx' })
    expect(await r.getText!()).toBe('One\na1\tc1\na2\tc2\na3\tc3\n\nTwo\nx')
    r.destroy()
    const all = await renderDocument({ container: mount(), source: bytes, type: 'xlsx', xlsx: { showHiddenCells: true, showHiddenSheets: true } })
    expect(await all.getText!()).toContain('One\na1\tb1\tc1')
    expect(await all.getText!()).toContain('Secret\nnope')
    all.destroy()
  })

  it('xlsx: reads the data for sheets that are not on screen, and can be aborted', async () => {
    const big = Array.from({ length: 5000 }, (_, i) => [`r${i}`])
    const bytes = makeWorkbook([{ name: 'A', rows: [['first']] }, { name: 'B', rows: big }])
    const r = await renderDocument({ container: mount(), source: bytes, type: 'xlsx' })
    const text = await r.getText!(2)
    expect(text.split('\n')).toHaveLength(5000)
    const ac = new AbortController()
    const p = r.getText!(2, ac.signal)
    ac.abort()
    await expect(p).rejects.toMatchObject({ name: 'AbortError' })
    r.destroy()
  })

  it('html: the sanitized markup the iframe shows, not scripts or the head', async () => {
    const src = '<html><head><title>T</title></head><body><h1>Hello</h1><script>x()</script><p>World <b>!</b></p></body></html>'
    const r = await renderDocument({ container: mount(), source: new File([src], 'p.html') })
    expect(await r.getText!()).toBe('Hello\nWorld !')
    r.destroy()
  })

  it('image: empty', async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0])
    const r = await renderDocument({ container: mount(), source: png, type: 'image' })
    expect(await r.getText!()).toBe('')
    r.destroy()
  })
})

describe('controller.getText', () => {
  it('resolves empty before a document is loaded', async () => {
    const v = createViewer({ host: mount() })
    expect(await v.getText()).toBe('')
    v.destroy()
  })

  it('falls back to the DOM for hidden pages (paged mode) and joins pages with a blank line', async () => {
    const host = mount()
    const docx = makeDocxLike()
    const v = createViewer({ host, renderers: { docx: async () => ({ render: docx }) } })
    await v.load(enc('x'), { type: 'docx' })
    // Paged mode hides every page but the current one.
    const pages = v.getResult()!.pages!
    expect(pages[1]!.style.display).toBe('none')
    expect(await v.getText()).toBe('Page one\nsecond line\n\nPage two\tcell\n\nPage three')
    expect(await v.getText({ page: 2 })).toBe('Page two\tcell')
    expect(await v.getText({ page: 4 })).toBe('')
    expect(await v.getText({ page: 0 })).toBe('')
    v.destroy()
  })

  it('prefers the renderer getText and passes the page and signal', async () => {
    const getText = vi.fn(async (page?: number) => `text:${page ?? 'all'}`)
    const v = createViewer({
      host: mount(),
      renderers: { docx: async () => ({ render: async ({ container }: any) => ({ type: 'docx', meta: { type: 'docx' }, destroy: () => container.replaceChildren(), getText }) }) },
    })
    await v.load(enc('x'), { type: 'docx' })
    const ac = new AbortController()
    expect(await v.getText({ page: 3, signal: ac.signal })).toBe('text:3')
    expect(getText).toHaveBeenCalledWith(3, ac.signal)
    expect(await v.getText()).toBe('text:all')
    ac.abort()
    await expect(v.getText({ signal: ac.signal })).rejects.toMatchObject({ name: 'AbortError' })
    v.destroy()
  })

  it('page-less formats fall back to the host DOM', async () => {
    const v = createViewer({
      host: mount(),
      renderers: {
        markdown: async () => ({
          render: async ({ container }: any) => {
            container.innerHTML = '<article><h1>Doc</h1><p>Body <em>text</em></p><ul><li>a</li><li>b</li></ul></article>'
            return { type: 'markdown', meta: { type: 'markdown' }, destroy: () => container.replaceChildren() }
          },
        }),
      },
    })
    await v.load(enc('x'), { type: 'markdown' })
    expect(await v.getText()).toBe('Doc\nBody text\na\nb')
    v.destroy()
  })
})

function makeDocxLike() {
  return async ({ container }: any) => {
    const mk = (inner: string): HTMLElement => {
      const s = document.createElement('section')
      s.innerHTML = inner
      container.appendChild(s)
      return s
    }
    const pages = [
      mk('<p>Page one</p><p>second line</p>'),
      mk('<table><tr><td>Page two</td><td>cell</td></tr></table>'),
      mk('<div>Page three</div>'),
    ]
    return { type: 'docx', meta: { type: 'docx', pageCount: 3 }, pages, destroy: () => container.replaceChildren() }
  }
}
