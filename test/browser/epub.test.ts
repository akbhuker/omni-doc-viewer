import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { renderDocument } from '../../src/core'
import type { RenderResult } from '../../src/core'
import { makeEpub, PNG_1X1 } from '../helpers/epub-fixtures'

let result: RenderResult | undefined
let container: HTMLDivElement
beforeEach(() => {
  container = document.createElement('div')
  container.style.width = '800px'
  document.body.appendChild(container)
  delete (window as any).__pwn
})
afterEach(() => {
  result?.destroy()
  result = undefined
  container.remove()
  vi.restoreAllMocks()
})

const open = (bytes: Uint8Array, extra: Record<string, unknown> = {}) =>
  renderDocument({ container, source: new File([bytes.slice()], 'book.epub'), ...extra })

const HOSTILE = `
<h1 id="top" onclick="window.__pwn=1">Title</h1>
<script>window.__pwn = 'script'</script>
<p id="p1" style="background:url(https://evil.test/bg.png)" class="x" onmouseover="window.__pwn=2">
  text <a href="javascript:window.__pwn=3">js</a>
  <a href="https://example.com/page">ext</a> <a href="mailto:a@b.c">mail</a>
  <a href="ftp://evil.test/x">ftp</a> <a href="data:text/html,&lt;b&gt;x">data</a> <a href="tel:123">tel</a>
  <a href="c2.xhtml#sec">to chapter 2</a> <a href="#top">to top</a> <a href="notes.txt">file</a>
</p>
<img src="https://evil.test/track.png" alt="remote"/>
<img src="img/cat.png" alt="local" name="cookie"/><a name="legacy">anchor</a>
<img src="../../../outside.png" alt="traversal"/>
<img src="missing.png" alt="missing"/>
<img src="img/cat.png" srcset="https://evil.test/x.png 2x, img/cat.png 1x" alt="srcset"/>
<img src="data:image/png;base64,${btoa(String.fromCharCode(...PNG_1X1))}" alt="data"/>
<img src="data:image/svg+xml,&lt;svg xmlns='http://www.w3.org/2000/svg' onload='window.__pwn=9'/&gt;" alt="datasvg"/>
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="50" height="50">
  <image xlink:href="https://evil.test/s.png" width="10" height="10"/>
  <image href="img/cat.png" width="10" height="10"/>
  <script>window.__pwn = 'svgscript'</script>
  <use href="https://evil.test/a.svg#x"/>
  <rect width="5" height="5" fill="url(https://evil.test/a.svg#g)"/>
  <a xlink:href="javascript:window.__pwn=4"><text>svg link</text></a>
  <style>@import url(https://evil.test/x.css);</style>
</svg>
<iframe src="https://evil.test/frame"></iframe>
<object data="https://evil.test/object"></object>
<embed src="https://evil.test/embed"/>
<form action="https://evil.test/post"><input name="q" value="x"/><button>go</button></form>
<style>@import url(https://evil.test/x.css); p { color: red }</style>
<link rel="stylesheet" href="https://evil.test/book.css"/>
<video poster="https://evil.test/p.png" src="https://evil.test/v.mp4"></video>
`

describe('epub in a real browser', () => {
  it('sanitizes hostile chapters and never touches the network', async () => {
    const bytes = await makeEpub({
      chapters: [
        { path: 'OEBPS/text/c1.xhtml', xhtml: HOSTILE },
        { path: 'OEBPS/text/c2.xhtml', xhtml: '<h2 id="sec">Chapter two</h2><p id="top">second</p><a href="c1.xhtml#p1">back</a>' },
      ],
      files: { 'OEBPS/text/img/cat.png': PNG_1X1, 'OEBPS/text/notes.txt': 'notes' },
    })
    const warnings: string[] = []
    result = await open(bytes, { onWarning: (w: { code: string }) => warnings.push(w.code) })
    expect(result.pages).toHaveLength(2)
    await new Promise((r) => setTimeout(r, 400)) // give any (forbidden) request time to appear

    expect((window as any).__pwn).toBeUndefined()
    expect(warnings).not.toContain('epub/unsanitized')
    expect(container.querySelector('script, iframe, object, embed, form, input, button, style, link, video, use, foreignObject')).toBeNull()
    expect(container.innerHTML).not.toContain('evil.test')
    expect(container.innerHTML).not.toMatch(/javascript:/i)
    expect(container.innerHTML).not.toMatch(/\son[a-z]+=/i)
    expect(container.querySelector('[style], [class*="x"], [name]')).toBeNull()
    expect(container.querySelector('[id$="-legacy"]')).not.toBeNull()
    const requests = performance.getEntriesByType('resource').map((e) => e.name)
    expect(requests.filter((n) => n.includes('evil.test'))).toEqual([])

    // Images: only zip-resolved ones (blob:) and the raster data: URI survive.
    const chapter1 = result.pages![0]!
    const srcs = Array.from(chapter1.querySelectorAll('img')).map((i) => i.getAttribute('src')!)
    expect(srcs.filter((s) => s.startsWith('blob:'))).toHaveLength(2) // img/cat.png and its srcset twin
    expect(srcs.filter((s) => s.startsWith('data:image/png'))).toHaveLength(1)
    expect(srcs.every((s) => s.startsWith('blob:') || s.startsWith('data:image/png'))).toBe(true)
    expect(Array.from(chapter1.querySelectorAll('img')).some((i) => i.hasAttribute('srcset'))).toBe(false)
    const svgImages = Array.from(chapter1.querySelectorAll('svg image'))
    expect(svgImages).toHaveLength(1)
    expect(svgImages[0]!.getAttribute('href')).toMatch(/^blob:/)
    expect(chapter1.querySelector('svg rect')?.hasAttribute('fill')).toBe(false)

    // Links.
    const links = Object.fromEntries(Array.from(chapter1.querySelectorAll('a')).map((a) => [a.textContent!.trim(), a]))
    expect(links.js!.hasAttribute('href')).toBe(false)
    expect(links.ftp!.hasAttribute('href')).toBe(false)
    expect(links.data!.hasAttribute('href')).toBe(false)
    expect(links.tel!.hasAttribute('href')).toBe(false)
    expect(links.file!.hasAttribute('href')).toBe(false)
    expect(links['svg link']?.hasAttribute('href') ?? false).toBe(false)
    for (const name of ['ext', 'mail']) {
      expect(links[name]!.getAttribute('target')).toBe('_blank')
      expect(links[name]!.getAttribute('rel')).toBe('noopener noreferrer')
    }
    expect(links.ext!.getAttribute('href')).toBe('https://example.com/page')
    expect(links.mail!.getAttribute('href')).toBe('mailto:a@b.c')

    // Ids are unique across chapters even though both define id="top".
    const ids = Array.from(container.querySelectorAll('[id]')).map((e) => e.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids.filter((id) => id.endsWith('-top'))).toHaveLength(2)
  })

  it('routes internal links through onNavigate (and the anchor) without touching location.hash', async () => {
    const navigated: number[] = []
    const bytes = await makeEpub({
      chapters: [
        { path: 'OEBPS/c1.xhtml', xhtml: '<p><a id="l2" href="c2.xhtml#sec">go</a> <a id="self" href="#end">end</a></p><p id="end">end</p>' },
        { path: 'OEBPS/c2.xhtml', xhtml: '<h2 id="sec">Two</h2><a id="back" href="c1.xhtml">back</a>' },
      ],
    })
    result = await open(bytes, { onNavigate: (n: number) => navigated.push(n) })
    const hash = location.hash
    container.querySelector<HTMLElement>('#l2, a[data-odv-epub="1"]')!.click()
    container.querySelector<HTMLElement>('a[data-odv-epub="0"][href$="-end"]')!.click()
    container.querySelector<HTMLElement>('a[data-odv-epub="0"]:not([href$="-end"])')!.click()
    expect(navigated).toEqual([2, 1, 1])
    expect(location.hash).toBe(hash)
  })

  it('scrolls to the anchor itself when no onNavigate is given', async () => {
    const bytes = await makeEpub({
      chapters: [
        { path: 'OEBPS/c1.xhtml', xhtml: '<p><a href="c2.xhtml#deep">go</a></p>' },
        { path: 'OEBPS/c2.xhtml', xhtml: `${'<p>filler</p>'.repeat(80)}<h2 id="deep">Deep</h2>` },
      ],
    })
    const scroller = document.createElement('div')
    scroller.style.cssText = 'height:300px;overflow:auto'
    container.appendChild(scroller)
    const host = document.createElement('div')
    scroller.appendChild(host)
    result = await renderDocument({ container: host, source: new File([bytes.slice()], 'b.epub') })
    container.querySelector<HTMLElement>('a[data-odv-epub]')!.click()
    await vi.waitFor(() => expect(scroller.scrollTop).toBeGreaterThan(500))
  })

  it('refuses paths that leave the zip and decodes percent-escaped ones', async () => {
    const bytes = await makeEpub({
      chapters: [
        {
          path: 'OEBPS/c1.xhtml',
          xhtml: '<img src="..%2f..%2fPNG.png" alt="enc"/><img src="%2e%2e/%2e%2e/PNG.png" alt="enc2"/><img src="..\\..\\PNG.png" alt="bs"/><img src="img/a%20b.png" alt="space"/><img src="/OEBPS/img/a b.png" alt="abs"/>',
        },
      ],
      files: { 'OEBPS/img/a b.png': PNG_1X1, 'PNG.png': PNG_1X1 },
    })
    result = await open(bytes)
    const alts = Array.from(container.querySelectorAll('img')).map((i) => i.alt)
    expect(alts.sort()).toEqual(['abs', 'space'])
  })

  it('revokes every object URL on destroy', async () => {
    const created: string[] = []
    const revoked: string[] = []
    const create = URL.createObjectURL.bind(URL)
    vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => {
      const u = create(b)
      created.push(u)
      return u
    })
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation((u) => {
      revoked.push(u)
    })
    const bytes = await makeEpub({
      chapters: [{ path: 'OEBPS/c1.xhtml', xhtml: '<img src="a.png"/><img src="b.png"/><img src="a.png"/>' }],
      files: { 'OEBPS/a.png': PNG_1X1, 'OEBPS/b.png': PNG_1X1 },
    })
    result = await open(bytes)
    expect(created).toHaveLength(2)
    result.destroy()
    result = undefined
    expect(revoked.sort()).toEqual(created.sort())
    expect(container.childElementCount).toBe(0)
  })

  it('reads sloppy XHTML (entities, unclosed tags) and searches across chapters', async () => {
    const bytes = await makeEpub({
      chapters: [
        { path: 'OEBPS/c1.xhtml', xhtml: '<p>caf&eacute;&nbsp;au lait<br><p>unclosed paragraph needle' },
        { path: 'OEBPS/c2.xhtml', xhtml: '<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><body><p>Second needle</p></body></html>' },
      ],
    })
    result = await open(bytes)
    expect(result.pages![0]!.textContent).toContain('café')
    const found = await result.search!.search('needle')
    expect(found.total).toBe(2)
    expect(found.matches.map((m) => m.page)).toEqual([1, 2])
  })

  it('ignores the book stylesheet and inline styling', async () => {
    const bytes = await makeEpub({
      chapters: [{ path: 'OEBPS/c1.xhtml', xhtml: '<html xmlns="http://www.w3.org/1999/xhtml"><head><style>p{display:none}</style><link rel="stylesheet" href="s.css"/></head><body><p style="display:none" class="hide">visible</p></body></html>' }],
      files: { 'OEBPS/s.css': 'p{display:none}' },
    })
    result = await open(bytes)
    const p = container.querySelector('p')!
    expect(getComputedStyle(p).display).toBe('block')
    expect(p.textContent).toBe('visible')
  })

  it('renders a big book chapter by chapter', async () => {
    const chapters = Array.from({ length: 300 }, (_, i) => ({ path: `OEBPS/c${i}.xhtml`, xhtml: `<h1>Chapter ${i}</h1><p>${'lorem ipsum '.repeat(200)}</p>` }))
    result = await open(await makeEpub({ chapters }))
    expect(result.meta.pageCount).toBe(300)
    expect(result.pages).toHaveLength(300)
  })

  it('applies DRM and invalid-container errors', async () => {
    const chapters = [{ path: 'OEBPS/c1.xhtml', xhtml: '<p>x</p>' }]
    const drm = await makeEpub({
      chapters,
      encryptionXml:
        '<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container" xmlns:enc="http://www.w3.org/2001/04/xmlenc#"><enc:EncryptedData><enc:EncryptionMethod Algorithm="http://www.w3.org/2001/04/xmlenc#aes128-cbc"/><enc:CipherData><enc:CipherReference URI="OEBPS/c1.xhtml"/></enc:CipherData></enc:EncryptedData></encryption>',
    })
    await expect(open(drm)).rejects.toMatchObject({ code: 'EPUB_ENCRYPTED', format: 'epub' })
    await expect(open(await makeEpub({ chapters, omitOpf: true }))).rejects.toMatchObject({ code: 'EPUB_INVALID' })
  })
})

describe('epub image bombs (real browser)', () => {
  it('drops an image whose header lies about its size without inflating it', async () => {
    const { withZeroEntry, lieAboutSize } = await import('../helpers/zip-bomb')
    const src = await makeEpub({ chapters: [{ path: 'OEBPS/c1.xhtml', xhtml: '<p>text</p><img src="big.png" alt="big"/><img src="ok.png" alt="ok"/>' }], files: { 'OEBPS/big.png': PNG_1X1, 'OEBPS/ok.png': PNG_1X1 } })
    const bytes = lieAboutSize(await withZeroEntry(src, 'OEBPS/big.png', 150_000_000), 'OEBPS/big.png', 100)
    const t0 = performance.now()
    result = await open(bytes)
    expect(performance.now() - t0).toBeLessThan(5000)
    expect(Array.from(container.querySelectorAll('img')).map((i) => i.alt)).toEqual(['ok'])
  })
})

describe('epub: shared size budget', () => {
  it('holds the book-wide budget while many images inflate at the same time', async () => {
    const { EPUB_LIMITS } = await import('../../src/core/renderers/epub')
    const saved = EPUB_LIMITS.totalBytes
    // Twelve 40 KB images that barely compress, read concurrently, against a 100 KB budget.
    const noise = (seed: number) => {
      const out = new Uint8Array(40_000)
      let x = seed * 2654435761
      for (let i = 0; i < out.length; i++) out[i] = (x = (x * 1103515245 + 12345) >>> 0) >>> 24
      out.set(PNG_1X1.subarray(0, 8)) // PNG signature
      return out
    }
    const files: Record<string, Uint8Array> = {}
    let body = ''
    for (let i = 0; i < 12; i++) {
      files[`OEBPS/img${i}.png`] = noise(i + 1)
      body += `<img src="img${i}.png" alt="i${i}"/>`
    }
    EPUB_LIMITS.totalBytes = 100_000
    try {
      const warnings: string[] = []
      result = await open(await makeEpub({ chapters: [{ path: 'OEBPS/c1.xhtml', xhtml: `<p>pics</p>${body}` }], files }), {
        onWarning: (w: { code: string }) => warnings.push(w.code),
      })
      const loaded = [...container.querySelectorAll('img')].filter((img) => img.getAttribute('src')).length
      expect(loaded).toBeLessThanOrEqual(2) // 2 x 40 KB fit in 100 KB; the third would not
      expect(warnings).toContain('epub/size-limit')
    } finally {
      EPUB_LIMITS.totalBytes = saved
    }
  })
})
