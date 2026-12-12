import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { renderDocument } from '../../src/core/render'
import type { RenderResult } from '../../src/core/types'
import { PNG_1X1 } from '../helpers/epub-fixtures'

let container: HTMLDivElement
let result: RenderResult | undefined
beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  delete (window as any).__pwn
})
afterEach(() => {
  result?.destroy()
  result = undefined
  container.remove()
  vi.restoreAllMocks()
})

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
const open = (rtf: string | Uint8Array, name = 'memo.rtf', extra: Record<string, unknown> = {}) =>
  renderDocument({ container, source: new File([typeof rtf === 'string' ? new TextEncoder().encode(rtf) : rtf.slice()], name), ...extra })

describe('rtf renderer', () => {
  it('shows formatted paragraphs, lists and tables as DOM', async () => {
    const rtf =
      '{\\rtf1\\ansi{\\fonttbl{\\f0\\fswiss Arial;}}{\\colortbl;\\red255\\green0\\blue0;}' +
      '\\pard\\qc{\\b Bold title}\\par' +
      '\\pard plain {\\i italic}{\\cf1 red} and {\\ul underlined}\\par' +
      '{\\pntext\\f0 \\u8226?\\tab}{\\*\\pn\\pnlvlblt}Bullet item\\par' +
      '\\trowd\\cellx3000\\cellx6000\\intbl A\\cell B\\cell\\row' +
      '\\pard After table\\par}'
    result = await open(rtf)
    expect(result.type).toBe('rtf')
    expect(result.pages).toHaveLength(1)
    expect(result.meta.pageCount).toBe(1)
    const page = container.querySelector('.odv-rtf-page')!
    expect(page.textContent).toContain('Bold title')
    expect(page.querySelector<HTMLElement>('p')!.style.textAlign).toBe('center')
    expect(Array.from(page.querySelectorAll<HTMLElement>('span')).find((s) => s.textContent === 'Bold title')?.style.fontWeight).toBe('700')
    expect(Array.from(page.querySelectorAll<HTMLElement>('span')).find((s) => s.textContent === 'red')?.style.color).toMatch(/^(#ff0000|rgb\(255, 0, 0\))$/)
    expect(page.querySelectorAll('table td')).toHaveLength(2)
    expect(page.textContent).toContain('After table')
  })

  it('never turns text into markup', async () => {
    const rtf = '{\\rtf1\\ansi <img src=x onerror="window.__pwn=1"> <script>window.__pwn=2</script> &lt;b&gt;\\par}'
    result = await open(rtf)
    expect(container.querySelector('img, script, b')).toBeNull()
    expect(container.textContent).toContain('<img src=x onerror="window.__pwn=1">')
    expect((window as any).__pwn).toBeUndefined()
  })

  it('only keeps http, https and mailto links, opened safely', async () => {
    const field = (url: string, text: string) => `{\\field{\\*\\fldinst HYPERLINK "${url}"}{\\fldrslt ${text}}}`
    result = await open(
      `{\\rtf1\\ansi ${field('https://example.com/a', 'web')} ${field('mailto:a@b.c', 'mail')} ${field('javascript:window.__pwn=1', 'js')} ${field('file:///etc/passwd', 'file')} ${field('data:text/html,x', 'data')}\\par}`,
    )
    const anchors = Array.from(container.querySelectorAll('a'))
    expect(anchors.map((a) => a.getAttribute('href'))).toEqual(['https://example.com/a', 'mailto:a@b.c'])
    for (const a of anchors) {
      expect(a.target).toBe('_blank')
      expect(a.rel).toBe('noopener noreferrer')
    }
    expect(container.textContent).toContain('js')
  })

  it('shows PNG pictures from object URLs and revokes them on destroy', async () => {
    const created: string[] = []
    const revoked: string[] = []
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
      const u = `blob:test/${created.length}`
      created.push(u)
      return u
    })
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation((u) => {
      revoked.push(u)
    })
    result = await open(`{\\rtf1\\ansi before {\\pict\\pngblip\\picw1\\pich1\\picwgoal600\\pichgoal600 ${hex(PNG_1X1)}} after\\par}`)
    const img = container.querySelector('img')!
    expect(img.getAttribute('src')).toBe('blob:test/0')
    expect(img.style.width).toBe('40px')
    result.destroy()
    result = undefined
    expect(revoked).toEqual(created)
  })

  it('searches the text', async () => {
    result = await open('{\\rtf1\\ansi alpha beta\\par gamma beta\\par}')
    const found = await result.search!.search('beta')
    expect(found.total).toBe(2)
  })

  it('does not hang or throw on malformed input', async () => {
    const t0 = performance.now()
    const cases: Array<string | Uint8Array> = [
      '{\\rtf1\\ansi truncated {\\b bold {\\i ital',
      '{'.repeat(200_000) + 'deep',
      '{\\rtf1 ' + '{\\b '.repeat(100_000) + 'x',
      '{\\rtf1 {\\pict\\pngblip\\bin2147483647 abc}} tail',
      '{\\rtf1 \\bin99999999999999999999 x}',
      '{\\rtf1 ' + '\\'.repeat(50_000),
      '{\\rtf1 ' + '\\par'.repeat(5000) + '}',
      '{\\rtf1 {\\pict\\pngblip 89504e47zzzz}} ok',
      new Uint8Array(Array.from({ length: 5000 }, (_, i) => (i * 31) % 256)),
    ]
    for (const c of cases) {
      const r = await open(c, 'bad.rtf', { type: 'rtf' })
      expect(r.pages).toHaveLength(1)
      r.destroy()
    }
    expect(performance.now() - t0).toBeLessThan(8000)
  })

  it('says so when there is no text, and detects RTF without a filename', async () => {
    result = await renderDocument({ container, source: new Blob([new TextEncoder().encode('{\\rtf1\\ansi }')]) })
    expect(result.type).toBe('rtf')
    expect(container.textContent).toMatch(/no readable text/i)
  })
})
