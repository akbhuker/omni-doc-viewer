/**
 * Word and PowerPoint files are untrusted: docx-preview and pptx-preview write
 * their markup straight into the page. These tests render hostile files with
 * the real engines and check that nothing runs, nothing is fetched, and normal
 * documents are left alone.
 */
import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import JSZip from 'jszip'
import { renderDocument } from '../../src/core'
import type { RenderResult, RenderWarning } from '../../src/core'
import { buildDocx, hostileDocx, hostilePptx, REL, wp, drawing, PNG_1X1, EVIL } from '../helpers/office-hostile'
import samplePptxUrl from '../../demo/public/samples/sample.pptx?url'
import sampleDocxUrl from '../../demo/public/samples/sample.docx?url'
import headingsDocxUrl from '../fixtures/generated/headings.docx?url'
import chartPptxUrl from '../fixtures/generated/chart.pptx?url'
import imagePptxUrl from '../fixtures/generated/image.pptx?url'

let result: RenderResult | undefined
let container: HTMLDivElement
const warnings: RenderWarning[] = []

beforeEach(() => {
  performance.clearResourceTimings()
  warnings.length = 0
  container = document.createElement('div')
  container.style.width = '800px'
  document.body.appendChild(container)
  delete (window as any).__pwn
})
afterEach(() => {
  result?.destroy()
  result = undefined
  container.remove()
})

const fetchBytes = async (url: string) => new Uint8Array(await (await fetch(url)).arrayBuffer())

async function open(source: Uint8Array | string, type: 'docx' | 'pptx') {
  result = await renderDocument({ container, source, type, onWarning: (w) => warnings.push(w) })
  // give any (forbidden) request or script time to show up
  await new Promise((r) => setTimeout(r, 700))
  return result
}

/** Everything the page asked the network for, other than our own dev server's assets. */
const outsideRequests = () =>
  performance
    .getEntriesByType('resource')
    .map((e) => e.name)
    .filter((n) => /evil\.test|\/(?:null|undefined)(?:$|\?)/.test(n))

const unsafeWarnings = (code: string) => warnings.filter((w) => w.code === code)

describe('docx: hostile file', () => {
  beforeEach(async () => {
    await open(await hostileDocx(), 'docx')
  })

  it('runs no script and makes no request', () => {
    expect((window as any).__pwn).toBeUndefined()
    expect(outsideRequests()).toEqual([])
  })

  it('leaves no active element, handler or dangerous URL in the output', () => {
    expect(container.querySelector('script, iframe, frame, object, embed, form, input, button, base, meta, link, use')).toBeNull()
    const html = container.innerHTML
    for (const el of Array.from(container.querySelectorAll('*'))) {
      expect(el.getAttributeNames().filter((n) => n.startsWith('on')), el.tagName).toEqual([])
    }
    expect(html).not.toMatch(/javascript:|vbscript:|file:\/\/|data:text/i)
    expect(html).not.toContain('evil.test')
    for (const el of Array.from(container.querySelectorAll('[src], [href], [srcset], [srcdoc]'))) {
      for (const name of ['src', 'href']) {
        const v = el.getAttribute(name)
        if (v == null) continue
        expect(v, `${el.tagName} ${name}`).toMatch(/^(?:https?:|mailto:|#|blob:|data:image\/)/i)
      }
    }
  })

  it('unlinks dangerous targets, hardens kept links, keeps text', () => {
    const link = (text: string) => Array.from(container.querySelectorAll('a')).find((a) => a.textContent === text)!
    for (const k of ['js', 'vb', 'data', 'file', 'ftp', 'tel']) {
      expect(link(`link-${k}`), k).toBeDefined()
      expect(link(`link-${k}`).hasAttribute('href'), k).toBe(false)
    }
    expect(link('link-https').getAttribute('href')).toBe('https://example.com/page')
    expect(link('link-https').getAttribute('target')).toBe('_blank')
    expect(link('link-https').getAttribute('rel')).toBe('noopener noreferrer')
    expect(link('link-mail').getAttribute('href')).toBe('mailto:a@b.c')
    expect(link('link-anchor').getAttribute('href')).toMatch(/^#odv-docx-\d+-bm1$/)
    expect(container.textContent).toContain('plain paragraph KEEP-ME')
    expect(container.textContent).toContain('field-js') // the field's visible text survives, unlinked
  })

  it('internal anchors still scroll, without touching the page URL', () => {
    const hash = location.hash
    const a = Array.from(container.querySelectorAll('a')).find((x) => x.textContent === 'link-anchor')!
    const target = container.querySelector('[id$="-bm1"]') as HTMLElement
    let scrolled = false
    target.scrollIntoView = () => {
      scrolled = true
    }
    const event = new MouseEvent('click', { bubbles: true, cancelable: true })
    a.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    expect(scrolled).toBe(true)
    expect(location.hash).toBe(hash)
  })

  it('keeps embedded images that are inside the file and drops the external ones', () => {
    const imgs = Array.from(container.querySelectorAll('img'))
    expect(imgs.length).toBeGreaterThanOrEqual(5)
    const withSrc = imgs.filter((i) => i.hasAttribute('src'))
    expect(withSrc.length).toBe(3) // png, svg-as-image, png with hostile alt
    expect(withSrc.every((i) => /^data:image\/(?:png|svg\+xml)/.test(i.getAttribute('src')!))).toBe(true)
    // the inline SVG image is inert inside <img>
    expect((window as any).__pwn).toBeUndefined()
  })

  it('turns an embedded HTML chunk (altChunk) into inert inline markup', () => {
    const chunk = container.querySelector('.odv-docx-altchunk')!
    expect(chunk).not.toBeNull()
    expect(chunk.textContent).toContain('alt-chunk text')
    expect(chunk.querySelector('script')).toBeNull()
    expect(chunk.querySelector('img')?.hasAttribute('src')).toBe(false)
  })

  it('keeps hostile CSS values out of the style elements and style attributes', () => {
    const css = Array.from(container.querySelectorAll('style')).map((s) => s.textContent).join('\n')
    expect(css).not.toMatch(/evil\.test|url\(null\)|@import/i)
    expect(css).not.toMatch(/(?:^|\})\s*body\s*\{/)
    expect(css).toContain('.odv-docx-content p') // normal rules survive
    for (const el of Array.from(container.querySelectorAll('[style]'))) {
      expect(el.getAttribute('style')).not.toMatch(/url\(\s*(?!["']?(?:data:image|blob:|#))/i)
    }
    // text that merely looks like markup is shown as text
    expect(container.textContent).toContain('<img src=x onerror="window.__pwn=5">')
    expect(container.querySelector('img[onerror]')).toBeNull()
  })

  it('reports it once, with counts', () => {
    const w = unsafeWarnings('docx/removed-unsafe-content')
    expect(w).toHaveLength(1)
    expect(w[0]!.format).toBe('docx')
    const d = w[0]!.details as Record<string, number>
    expect(d.links).toBeGreaterThanOrEqual(6)
    expect(d.elements).toBeGreaterThanOrEqual(1)
    expect(d.styles).toBeGreaterThanOrEqual(1)
    expect(w[0]!.message).toMatch(/unsafe link/)
  })
})

describe('docx: embedded HTML (altChunk) is never given a frame', () => {
  const chunkHtml = (pad = 0) =>
    `<html><body><p>chunk text</p><script>window.parent.__pwn='chunk'; window.top.__pwn='chunk'</script><iframe src="${EVIL}/inner"></iframe><img src="${EVIL}/chunk.png">${pad ? `<!--${'x'.repeat(pad)}-->` : ''}</body></html>`
  const altDocx = (chunks: number, pad = 0) =>
    buildDocx({
      body: wp('before') + Array.from({ length: chunks }, (_, i) => `<w:altChunk r:id="rIdAlt${i}"/>`).join('') + wp('after'),
      rels: Array.from({ length: chunks }, (_, i) => ({ id: `rIdAlt${i}`, type: REL.afChunk, target: `afchunk${i}.html` })),
      files: Object.fromEntries(Array.from({ length: chunks }, (_, i) => [`word/afchunk${i}.html`, chunkHtml(pad)])),
    })

  /** Watches the whole document for frames: creation through the DOM API, and any that gets attached. */
  function watchFrames() {
    const created: string[] = []
    const attached: string[] = []
    const protoDoc = Document.prototype
    const origCreate = protoDoc.createElement
    const origCreateNS = protoDoc.createElementNS
    const isFrame = (n: string) => /^(?:iframe|frame|frameset|object|embed)$/i.test(n)
    protoDoc.createElement = function (this: Document, name: string, ...rest: unknown[]) {
      if (isFrame(name)) created.push(name)
      return (origCreate as any).call(this, name, ...rest)
    } as typeof protoDoc.createElement
    protoDoc.createElementNS = function (this: Document, ns: string | null, name: string, ...rest: unknown[]) {
      if (isFrame(name)) created.push(name)
      return (origCreateNS as any).call(this, ns, name, ...rest)
    } as typeof protoDoc.createElementNS
    const mo = new MutationObserver((records) => {
      for (const r of records)
        r.addedNodes.forEach((n) => {
          if (n.nodeType !== 1) return
          const el = n as Element
          if (isFrame(el.localName)) attached.push(el.localName)
          el.querySelectorAll('iframe, frame, frameset, object, embed').forEach((f) => attached.push(f.localName))
        })
    })
    mo.observe(document, { childList: true, subtree: true })
    return {
      created,
      attached,
      stop() {
        attached.push(...mo.takeRecords().flatMap((r) => Array.from(r.addedNodes)).filter((n) => n.nodeType === 1 && isFrame((n as Element).localName)).map((n) => (n as Element).localName))
        mo.disconnect()
        protoDoc.createElement = origCreate
        protoDoc.createElementNS = origCreateNS
      },
    }
  }

  it('creates no frame at all while rendering, and shows the chunk as inert markup', async () => {
    const watch = watchFrames()
    try {
      await open(await altDocx(2), 'docx')
    } finally {
      watch.stop()
    }
    expect(watch.created).toEqual([])
    expect(watch.attached).toEqual([])
    expect((window as any).__pwn).toBeUndefined()
    expect(container.querySelector('iframe, frame, object, embed, script')).toBeNull()
    const chunks = Array.from(container.querySelectorAll('.odv-docx-altchunk'))
    expect(chunks).toHaveLength(2)
    for (const c of chunks) {
      expect(c.textContent).toContain('chunk text')
      expect(c.querySelector('img')?.hasAttribute('src') ?? false).toBe(false)
    }
    expect(container.querySelector('[data-odv-altchunk]')).toBeNull()
    expect(outsideRequests()).toEqual([])
  })

  it('stays inert for the whole of a slow render (many large chunks)', async () => {
    const bytes = await altDocx(6, 3_000_000)
    let ticks = 0
    let ranAt: number | undefined
    const poll = setInterval(() => {
      ticks++
      if ((window as any).__pwn !== undefined && ranAt === undefined) ranAt = ticks
    }, 0)
    const watch = watchFrames()
    try {
      result = await renderDocument({ container, source: bytes, type: 'docx', onWarning: (w) => warnings.push(w) })
      await new Promise((r) => setTimeout(r, 700))
    } finally {
      watch.stop()
      clearInterval(poll)
    }
    expect(ticks).toBeGreaterThan(1)
    expect(ranAt).toBeUndefined()
    expect((window as any).__pwn).toBeUndefined()
    expect(watch.created).toEqual([])
    expect(watch.attached).toEqual([])
    expect(container.querySelectorAll('.odv-docx-altchunk')).toHaveLength(6)
    expect(outsideRequests()).toEqual([])
  })
})

describe('docx: ids cannot shadow the page (DOM clobbering)', () => {
  it('namespaces bookmark ids, drops names, keeps anchors working', async () => {
    const names = ['alert', 'location', 'foo', 'document', 'getElementById', 'odv_probe']
    const bytes = await buildDocx({
      body:
        names.map((n, i) => `<w:p><w:bookmarkStart w:id="${i}" w:name="${n}"/><w:r><w:t>mark-${n}</w:t></w:r><w:bookmarkEnd w:id="${i}"/></w:p>`).join('') +
        `<w:p><w:hyperlink w:anchor="foo"><w:r><w:t>to-foo</w:t></w:r></w:hyperlink></w:p>` +
        `<w:p><w:r><w:pict><v:rect style="width:10pt;height:10pt" fillcolor="url(#foo)"/></w:pict></w:r></w:p>`,
    })
    const before = { alert: window.alert, location: window.location, document: window.document, getElementById: document.getElementById }
    await open(bytes, 'docx')
    const w = window as any
    expect(w.foo).toBeUndefined()
    expect(w.odv_probe).toBeUndefined()
    expect(window.alert).toBe(before.alert)
    expect(window.location).toBe(before.location)
    expect(window.document).toBe(before.document)
    expect(document.getElementById).toBe(before.getElementById)
    expect(document.getElementById('foo')).toBeNull()
    expect(document.getElementById('alert')).toBeNull()
    const ids = Array.from(container.querySelectorAll('[id]')).map((e) => e.id)
    expect(ids.length).toBeGreaterThanOrEqual(names.length)
    expect(ids.every((id) => /^odv-docx-\d+-/.test(id))).toBe(true)
    expect(container.querySelector('[name]')).toBeNull()
    // the in-document link follows its target
    const link = Array.from(container.querySelectorAll('a')).find((a) => a.textContent === 'to-foo')!
    expect(container.querySelector(link.getAttribute('href')!)).not.toBeNull()
    expect(link.getAttribute('href')).toMatch(/^#odv-docx-\d+-foo$/)
    // and so does a paint reference
    expect(container.querySelector('[fill]')?.getAttribute('fill') ?? '').toMatch(/^url\(#odv-docx-\d+-foo\)$/)
  })

  it('two documents on one page get different prefixes', async () => {
    const bytes = await buildDocx({ body: `<w:p><w:bookmarkStart w:id="1" w:name="same"/><w:r><w:t>x</w:t></w:r><w:bookmarkEnd w:id="1"/></w:p>` })
    await open(bytes, 'docx')
    const first = container.querySelector('[id$="-same"]')!.id
    const second = document.createElement('div')
    document.body.appendChild(second)
    const r2 = await renderDocument({ container: second, source: bytes, type: 'docx' })
    const secondId = second.querySelector('[id$="-same"]')!.id
    r2.destroy()
    second.remove()
    expect(secondId).not.toBe(first)
  })

  it('outline, search and print still work on a document with bookmarks', async () => {
    const heading = (t: string) => `<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:bookmarkStart w:id="9" w:name="_Toc1"/><w:r><w:t>${t}</w:t></w:r><w:bookmarkEnd w:id="9"/></w:p>`
    const bytes = await buildDocx({
      body: heading('First heading') + wp('needle in a haystack') + heading('Second heading'),
      styles: `<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:pPr><w:outlineLvl w:val="0"/></w:pPr></w:style>`,
    })
    await open(bytes, 'docx')
    expect(result!.outline).toBeDefined()
    const items = await result!.outline!.items()
    expect(items.map((i: { title: string }) => i.title)).toEqual(['First heading', 'Second heading'])
    const hits = await result!.search!.search('needle')
    expect(hits.total).toBe(1)
  })
})

describe('docx: other vectors', () => {
  it('cleans VML shape attributes (style, fill, stroke) and unresolved images', async () => {
    const bytes = await buildDocx({
      body:
        `<w:p><w:r><w:pict><v:rect style="width:10pt;height:10pt;background:url(${EVIL}/a.png);color:red" fillcolor="url(${EVIL}/f.svg#g)" onclick="window.__pwn=1"><v:stroke color="url(${EVIL}/s.svg#g)" weight="2pt"/></v:rect></w:pict></w:r></w:p>` +
        `<w:p><w:r><w:pict><v:shape style="width:10pt" onload="window.__pwn=2"><v:imagedata r:id="missing"/></v:shape></w:pict></w:r></w:p>` +
        wp('after'),
    })
    await open(bytes, 'docx')
    expect(outsideRequests()).toEqual([])
    expect(container.innerHTML).not.toContain('evil.test')
    for (const el of Array.from(container.querySelectorAll('*'))) {
      expect(el.getAttributeNames().filter((n) => n.startsWith('on')), el.tagName).toEqual([])
    }
    expect(container.textContent).toContain('after')
    expect(unsafeWarnings('docx/removed-unsafe-content')).toHaveLength(1)
  })

  it('refuses a style value that closes its rule (font name, numbering text)', async () => {
    const bytes = await buildDocx({
      body: wp('styled', '', '<w:pStyle w:val="Evil"/>') + `<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>listed</w:t></w:r></w:p>`,
      styles: `<w:style w:type="paragraph" w:styleId="Evil"><w:name w:val="Evil"/><w:rPr><w:rFonts w:ascii="X;}body{background:url(${EVIL}/font.png)}.q{"/><w:color w:val="00ff00"/></w:rPr></w:style>`,
      numbering: `<w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="x;}html{background:url(${EVIL}/num.png)}y{"/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>`,
    })
    await open(bytes, 'docx')
    expect(outsideRequests()).toEqual([])
    const css = Array.from(container.querySelectorAll('style')).map((s) => s.textContent).join('\n')
    expect(css).not.toContain('evil.test')
    expect(css).not.toMatch(/(?:^|\})\s*(?:body|html)\s*\{/)
    expect(container.textContent).toContain('listed')
  })

  it('cleans content the engine adds after the first pass (and warns once)', async () => {
    await open(await buildDocx({ body: wp('hello') }), 'docx')
    expect(warnings).toEqual([])
    const late = document.createElement('div')
    late.innerHTML = `<p>late</p><script>window.__pwn=1</script><a href="javascript:window.__pwn=2" onclick="window.__pwn=3">x</a><img src="data:text/html,x">`
    container.querySelector('article')!.appendChild(late)
    await new Promise((r) => setTimeout(r, 50))
    expect(late.querySelector('script')).toBeNull()
    expect(late.querySelector('a')!.hasAttribute('href')).toBe(false)
    expect(late.querySelector('a')!.hasAttribute('onclick')).toBe(false)
    expect(late.querySelector('img')!.hasAttribute('src')).toBe(false)
    expect(unsafeWarnings('docx/removed-unsafe-content')).toHaveLength(1)
    late.appendChild(Object.assign(document.createElement('iframe'), { src: 'https://evil.test/f' }))
    await new Promise((r) => setTimeout(r, 50))
    expect(unsafeWarnings('docx/removed-unsafe-content')).toHaveLength(1)
  })
})

describe('docx: normal documents are not touched', () => {
  const richDocx = () =>
    buildDocx({
      body:
        wp('Heading', '<w:b/><w:sz w:val="32"/><w:color w:val="1F3864"/><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman"/>', '<w:pStyle w:val="Fancy"/>') +
        `<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>bullet</w:t></w:r></w:p>` +
        `<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr></w:pPr><w:r><w:t>numbered</w:t></w:r></w:p>` +
        `<w:tbl><w:tblPr><w:tblBorders><w:top w:val="single" w:sz="4" w:color="FF0000"/></w:tblBorders></w:tblPr><w:tr><w:tc><w:tcPr><w:shd w:val="clear" w:fill="D9E2F3"/></w:tcPr>${wp('cell')}</w:tc></w:tr></w:tbl>` +
        `<w:p><w:hyperlink r:id="rIdWeb"><w:r><w:t>site</w:t></w:r></w:hyperlink><w:bookmarkStart w:id="1" w:name="top"/><w:bookmarkEnd w:id="1"/><w:hyperlink w:anchor="top"><w:r><w:t>to top</w:t></w:r></w:hyperlink></w:p>` +
        `<w:p>${drawing('rIdPng')}</w:p>`,
      rels: [
        { id: 'rIdWeb', type: REL.hyperlink, target: 'https://example.com/', external: true },
        { id: 'rIdPng', type: REL.image, target: 'media/a.png' },
      ],
      styles: `<w:style w:type="paragraph" w:styleId="Fancy"><w:name w:val="Fancy"/><w:pPr><w:spacing w:before="120" w:after="120"/><w:shd w:val="clear" w:fill="FFF2CC"/></w:pPr><w:rPr><w:rFonts w:ascii="Georgia"/><w:color w:val="C00000"/><w:sz w:val="28"/></w:rPr></w:style>`,
      numbering:
        `<w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/></w:lvl></w:abstractNum>` +
        `<w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/></w:lvl></w:abstractNum>` +
        `<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num>`,
      files: { 'word/media/a.png': PNG_1X1 },
    })

  it.each([
    ['sample.docx', () => fetchBytes(sampleDocxUrl)],
    ['headings.docx', () => fetchBytes(headingsDocxUrl)],
    ['a styled document with lists, a table, a link and a picture', richDocx],
  ])('%s: no warning, nothing removed', async (_name, load) => {
    await open(await load(), 'docx')
    expect(warnings.map((w) => w.code)).toEqual([])
    expect(outsideRequests()).toEqual([])
  })

  it('the styled document keeps its formatting', async () => {
    await open(await richDocx(), 'docx')
    const css = Array.from(container.querySelectorAll('style')).map((s) => s.textContent).join('\n')
    expect(css).toMatch(/font-family: Georgia/)
    expect(css).toMatch(/color: #C00000|color: rgb\(192, 0, 0\)/i)
    expect(css).toContain('counter-increment')
    expect(container.querySelector('td')!.getAttribute('style')).toMatch(/background/i)
    expect(container.querySelector('img')!.getAttribute('src')).toMatch(/^data:image\/png/)
    expect(Array.from(container.querySelectorAll('a')).find((a) => a.textContent === 'site')!.getAttribute('target')).toBe('_blank')
  })
})

describe('pptx: hostile deck', () => {
  beforeEach(async () => {
    await open(await hostilePptx(await fetchBytes(samplePptxUrl)), 'pptx')
  })

  it('runs no script and makes no request (not even to the page origin)', () => {
    expect((window as any).__pwn).toBeUndefined()
    expect(outsideRequests()).toEqual([])
  })

  it('shows markup-looking text as text', () => {
    const text = container.textContent!
    expect(text).toContain('<img src="https://evil.test/text-img.png" onerror="window.__pwn=1"> PPTX-RAW')
    expect(text).toContain('<b>bold?</b>')
    expect(text).toContain('<img src="https://evil.test/cdata.png" onerror="window.__pwn=3">') // CDATA is escaped, not parsed
    expect(container.querySelector('b, svg[onload], img[onerror]')).toBeNull()
  })

  it('has no links, no active element, no handler and no remote source', () => {
    expect(container.querySelector('a[href]')).toBeNull()
    expect(container.querySelector('script, iframe, object, embed, form, base, meta, link')).toBeNull()
    const html = container.innerHTML
    for (const el of Array.from(container.querySelectorAll('*'))) {
      expect(el.getAttributeNames().filter((n) => n.startsWith('on')), el.tagName).toEqual([])
    }
    expect(html).not.toMatch(/javascript:|ppaction:|file:\/\//i)
    for (const el of Array.from(container.querySelectorAll('*'))) {
      expect(el.getAttributeNames().map((n) => el.getAttribute(n)).join(' '), el.tagName).not.toContain('evil.test')
    }
    for (const el of Array.from(container.querySelectorAll('[src]'))) {
      expect(el.getAttribute('src')).toMatch(/^(?:blob:|data:image\/)/)
    }
    for (const el of Array.from(container.querySelectorAll('[style]'))) {
      expect(el.getAttribute('style')).not.toMatch(/url\(\s*(?!["']?(?:data:image|blob:|#))/i)
    }
  })

  it('keeps pictures and media that are inside the deck', () => {
    const imgs = Array.from(container.querySelectorAll('img')).filter((i) => i.getAttribute('src')?.startsWith('blob:'))
    expect(imgs.length).toBeGreaterThanOrEqual(5) // blocked external pictures become a blank pixel, local ones stay
    expect(container.querySelector('video')?.getAttribute('src')).toMatch(/^blob:/) // the local video only
    expect(container.querySelectorAll('video, audio')).toHaveLength(1)
  })

  it('reports it once, with counts', () => {
    const w = unsafeWarnings('pptx/removed-unsafe-content')
    expect(w).toHaveLength(1)
    expect(w[0]!.format).toBe('pptx')
    expect((w[0]!.details as Record<string, number>).externalRelationships).toBeGreaterThanOrEqual(8)
  })

  it('still renders both slides, in order', () => {
    expect(result!.meta.pageCount).toBe(2)
  })
})

describe('pptx: normal decks are not touched', () => {
  it.each([
    ['sample.pptx', samplePptxUrl, 2],
    ['a chart deck', chartPptxUrl, 1],
    ['a deck with a picture', imagePptxUrl, 1],
  ])('%s: no warning, still renders', async (_name, url, pages) => {
    await open(await fetchBytes(url), 'pptx')
    expect(result!.meta.pageCount).toBe(pages)
    expect(warnings.map((w) => w.code)).toEqual([])
    expect(outsideRequests()).toEqual([])
  })

  it('the chart deck still draws its chart', async () => {
    await open(await fetchBytes(chartPptxUrl), 'pptx')
    expect(container.querySelector('.pptx-preview-slide-wrapper canvas, .pptx-preview-slide-wrapper svg')).not.toBeNull()
  })

  it('a deck with a picture keeps it as a blob: image', async () => {
    await open(await fetchBytes(imagePptxUrl), 'pptx')
    expect(container.querySelector('img[src^="blob:"]')).not.toBeNull()
  })

  it('cleans nodes added after the first pass', async () => {
    await open(await fetchBytes(samplePptxUrl), 'pptx')
    const late = document.createElement('div')
    late.innerHTML = '<span onclick="window.__pwn=1">x</span><iframe src="https://evil.test/f"></iframe>'
    container.querySelector('.pptx-preview-slide-wrapper')!.appendChild(late)
    await new Promise((r) => setTimeout(r, 50))
    expect(late.querySelector('iframe')).toBeNull()
    expect(late.querySelector('span')!.hasAttribute('onclick')).toBe(false)
    expect(unsafeWarnings('pptx/removed-unsafe-content')).toHaveLength(1)
  })

  it('does not alter the deck bytes it was given', async () => {
    const bytes = await hostilePptx(await fetchBytes(samplePptxUrl))
    const before = Array.from(bytes.slice(0, 64)).join()
    await open(bytes, 'pptx')
    expect(Array.from(bytes.slice(0, 64)).join()).toBe(before)
    expect(await JSZip.loadAsync(bytes).then((z) => Object.keys(z.files).some((n) => n.includes('odvblocked')))).toBe(false)
  })
})

describe('pptx: CDATA that could survive the clean-up is refused', () => {
  it('refuses a deck whose CDATA sections would re-join into a new marker, before the engine runs', async () => {
    const zip = await JSZip.loadAsync(await fetchBytes(samplePptxUrl))
    const slide = await zip.file('ppt/slides/slide1.xml')!.async('string')
    const trick = '<!<![CDATA[]]>[CDATA[<img src=x onerror="window.__pwn=1">]]>'
    zip.file('ppt/slides/slide1.xml', slide.replace(/<a:t>([^<]*)<\/a:t>/, `<a:t>$1${trick}</a:t>`))
    const bytes = new Uint8Array(await zip.generateAsync({ type: 'uint8array' }))
    const err = await open(bytes, 'pptx').then(
      () => undefined,
      (e: { code?: string }) => e,
    )
    expect(err?.code).toBe('PPTX_UNSAFE')
    await new Promise((r) => setTimeout(r, 300))
    expect((window as any).__pwn).toBeUndefined()
    expect(document.querySelector('.pptx-preview-slide-wrapper')).toBeNull() // the engine never rendered a slide
  })
})
