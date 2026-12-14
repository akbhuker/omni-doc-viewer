import { describe, it, expect, vi, afterEach } from 'vitest'
import { renderDocument } from '../../src/core/render'
import { printDocument } from '../../src/core/viewer/print'
import { resolveWatermark } from '../../src/core/viewer/watermark'
import { makeWorkbook } from '../helpers/xlsx-fixtures'

function mount(): HTMLDivElement {
  const el = document.createElement('div')
  Object.defineProperty(el, 'clientHeight', { value: 400, configurable: true })
  document.body.appendChild(el)
  return el
}

function parse(html: string): Document {
  return new DOMParser().parseFromString(`<!doctype html><body>${html}`, 'text/html')
}

describe('getPrintHtml: csv', () => {
  it('contains every row, not just the virtualized window', async () => {
    const lines = ['h1,h2', ...Array.from({ length: 5000 }, (_, r) => `a${r},b${r}`)]
    const result = await renderDocument({ container: mount(), source: new TextEncoder().encode(lines.join('\n')), type: 'csv' })
    const doc = parse(result.getPrintHtml!())
    expect(doc.querySelectorAll('tbody tr')).toHaveLength(5000)
    expect(Array.from(doc.querySelectorAll('thead th')).map((t) => t.textContent)).toEqual(['h1', 'h2'])
    expect(doc.querySelector('tbody tr:last-child')!.textContent).toBe('a4999b4999')
    result.destroy()
  })

  it('escapes cell text', async () => {
    const result = await renderDocument({
      container: mount(),
      source: new TextEncoder().encode('h\n"<img src=x onerror=alert(1)> & ""q"""'),
      type: 'csv',
    })
    const html = result.getPrintHtml!()
    expect(html).not.toContain('<img')
    const doc = parse(html)
    expect(doc.querySelector('tbody td')!.textContent).toBe('<img src=x onerror=alert(1)> & "q"')
    result.destroy()
  })

  it('includes the truncation notice when rows were cut', async () => {
    const lines = ['h', ...Array.from({ length: 30 }, (_, r) => `r${r}`)]
    const result = await renderDocument({
      container: mount(),
      source: new TextEncoder().encode(lines.join('\n')),
      type: 'csv',
      csv: { maxRows: 10 },
    })
    const doc = parse(result.getPrintHtml!())
    expect(doc.querySelectorAll('tbody tr')).toHaveLength(10)
    expect(doc.querySelector('.odv-print-notice')?.textContent).toMatch(/10 of 30/)
    result.destroy()
  })
})

describe('getPrintHtml: xlsx', () => {
  it('prints the active sheet in full, honouring hidden cells and horizontal merges', async () => {
    const rows = Array.from({ length: 3000 }, (_, r) => [`a${r}`, `hid${r}`, `c${r}`])
    rows[0] = ['Title', '', 'z']
    const bytes = makeWorkbook([
      { name: 'One', rows, merges: ['A1:B1'], hiddenCols: [1], hiddenRows: [1] },
      { name: 'Two', rows: [['second']] },
    ])
    const result = await renderDocument({ container: mount(), source: bytes, type: 'xlsx' })
    await result.preparePrint!() // a big sheet's rows stream in behind the first screen
    let doc = parse(result.getPrintHtml!())
    expect(Array.from(doc.querySelectorAll('thead th')).map((t) => t.textContent)).toEqual(['A', 'C'])
    expect(doc.querySelectorAll('tbody tr')).toHaveLength(2999)
    expect(doc.querySelector('tbody tr:last-child')!.textContent).toBe('a2999c2999') // from the last chunk
    expect(Array.from(doc.querySelector('tbody tr')!.children).map((c) => c.textContent)).toEqual(['Title', 'z'])
    expect(doc.body.textContent).not.toContain('hid')
    expect(doc.body.textContent).not.toContain('a1c1')
    await result.goToPage!(2)
    await result.preparePrint!()
    doc = parse(result.getPrintHtml!())
    expect(doc.querySelector('tbody')!.textContent).toBe('second')
    result.destroy()
  })

  it('uses colspan for merges that stay horizontal', async () => {
    const result = await renderDocument({
      container: mount(),
      source: makeWorkbook([{ name: 'S', rows: [['T', '', ''], ['a', 'b', 'c']], merges: ['A1:C1'] }]),
      type: 'xlsx',
    })
    const doc = parse(result.getPrintHtml!())
    const first = doc.querySelector('tbody tr')!
    expect(first.children).toHaveLength(1)
    expect(first.children[0]!.getAttribute('colspan')).toBe('3')
    result.destroy()
  })
})

describe('printDocument', () => {
  afterEach(() => {
    document.body.innerHTML = ''
    vi.useRealTimers()
  })

  const frame = (): HTMLIFrameElement | null => document.body.querySelector('iframe')
  /** Call right after printDocument() (printing is async): replaces the frame's print(). */
  function stubPrint(): ReturnType<typeof vi.fn> {
    const print = vi.fn()
    ;(frame()!.contentWindow as any).print = print
    return print
  }

  it('prints printHtml instead of the host DOM', async () => {
    const host = document.createElement('div')
    host.innerHTML = '<p>LIVE DOM</p>'
    printDocument({ type: 'csv', host, printHtml: '<table><tbody><tr><td>FULL DATA</td></tr></tbody></table>' } as any)
    const print = stubPrint()
    const html = frame()!.contentWindow!.document.body.innerHTML
    expect(html).toContain('FULL DATA')
    expect(html).not.toContain('LIVE DOM')
    await vi.waitFor(() => expect(print).toHaveBeenCalledTimes(1), { timeout: 3000 })
  })

  it('prints exactly once even though both load and the fallback timer trigger it', async () => {
    const host = document.createElement('div')
    host.innerHTML = '<p>x</p>'
    printDocument({ type: 'html', host })
    const print = stubPrint()
    await new Promise((r) => setTimeout(r, 1200))
    expect(print).toHaveBeenCalledTimes(1)
  })

  it('does not mutate the live DOM: hidden pages stay hidden but are printed', async () => {
    const host = document.createElement('div')
    const p1 = document.createElement('section')
    p1.textContent = 'page one'
    const p2 = document.createElement('section')
    p2.textContent = 'page two'
    p2.style.display = 'none'
    host.append(p1, p2)
    document.body.appendChild(host)
    const mutations: string[] = []
    new MutationObserver((rs) => rs.forEach((r) => mutations.push(r.type))).observe(host, { attributes: true, subtree: true, childList: true })
    printDocument({ type: 'docx', host, pages: [p1, p2] })
    const printed = frame()!.contentWindow!.document.body
    expect(printed.textContent).toContain('page two')
    expect(printed.querySelectorAll('section')[1]!.getAttribute('style') ?? '').not.toMatch(/display:\s*none/)
    expect(p2.style.display).toBe('none')
    await Promise.resolve()
    expect(mutations).toEqual([])
  })

  describe('print frame layout', () => {
    const css = (): string => frame()!.contentWindow!.document.head.textContent ?? ''
    const zoomOf = (): number => Number(/\.odv-print\{zoom:([\d.]+)/.exec(css())?.[1])

    it('repeats the page margin on every printed sheet, not just the first and last', () => {
      // `@page{margin:0}` hides the browser header/footer, so margins are body padding; without
      // `box-decoration-break:clone` sheets 2..n would run flush to the paper edge.
      const host = document.createElement('div')
      host.innerHTML = '<p>x</p>'
      printDocument({ type: 'markdown', host })
      expect(css()).toMatch(/@page\{margin:0\}/)
      expect(css()).toMatch(/body\{[^}]*padding:12mm[^}]*box-decoration-break:clone/)
      expect(css()).toMatch(/body\{[^}]*-webkit-box-decoration-break:clone/)
    })

    it('starts every DOCX page on its own sheet without splitting it, and drops the on-screen page chrome', () => {
      const host = document.createElement('div')
      host.innerHTML = '<div class="odv-docx"><div class="odv-docx-content-wrapper"><section>a</section><section>b</section></div></div>'
      printDocument({ type: 'docx', host })
      const rules = css()
      expect(rules).toMatch(/\.odv-print \.odv-docx-content-wrapper>section\{[^}]*break-after:page/)
      expect(rules).toMatch(/\.odv-print \.odv-docx-content-wrapper>section\{[^}]*break-inside:avoid/)
      expect(rules).toMatch(/\.odv-print \.odv-docx-content-wrapper>section\{[^}]*box-shadow:none!important/)
      expect(rules).toMatch(/\.odv-print \.odv-docx-content-wrapper>section:last-of-type\{[^}]*break-after:auto/)
    })

    it('fits a DOCX page declared in points (612pt = 816px) into the printable width instead of squeezing its text', () => {
      const host = document.createElement('div')
      const page = document.createElement('section')
      page.style.width = '612pt'
      page.textContent = 'a'
      host.appendChild(page)
      printDocument({ type: 'docx', host, pages: [page] })
      expect(zoomOf()).toBeCloseTo(680 / 816, 3)
    })

    it('scales a watermarked PDF to the printable height as well as the width', async () => {
      const tall = async (n: number) => ({ blob: new Blob([`page${n}`], { type: 'image/jpeg' }), width: 1000, height: 1800 })
      printDocument({
        type: 'pdf',
        host: null,
        bytes: new Uint8Array([1]),
        watermark: resolveWatermark('X'),
        renderPageImage: tall,
        pageCount: 1,
      })
      await vi.waitFor(() => expect(frame()).not.toBeNull())
      // Width alone would give 680/1000 = 0.68, a 1224px-tall image: taller than a sheet's ~1030px.
      expect(zoomOf()).toBeLessThan(0.58)
      expect(zoomOf() * 1800).toBeLessThanOrEqual(1030 + 0.5)
    })
  })

  it('replaces canvases by images carrying their pixels, class and size', () => {
    const host = document.createElement('div')
    const canvas = document.createElement('canvas')
    canvas.className = 'chart'
    canvas.width = 200
    canvas.height = 100
    canvas.style.width = '100px'
    canvas.style.height = '50px'
    canvas.toDataURL = () => 'data:image/png;base64,AAAA'
    host.appendChild(canvas)
    printDocument({ type: 'pptx', host })
    const body = frame()!.contentWindow!.document.body
    expect(body.querySelector('canvas')).toBeNull()
    const img = body.querySelector('img')!
    expect(img.getAttribute('src')).toBe('data:image/png;base64,AAAA')
    expect(img.className).toBe('chart')
    expect(img.style.width).toBe('100px')
    expect(img.style.height).toBe('50px')
    expect(host.querySelector('canvas')).toBe(canvas) // live DOM untouched
  })

  it('leaves tainted canvases alone', () => {
    const host = document.createElement('div')
    const canvas = document.createElement('canvas')
    canvas.width = 10
    canvas.height = 10
    canvas.toDataURL = () => {
      throw new DOMException('tainted', 'SecurityError')
    }
    host.appendChild(canvas)
    printDocument({ type: 'pptx', host })
    expect(frame()!.contentWindow!.document.body.querySelector('canvas')).not.toBeNull()
  })
})
