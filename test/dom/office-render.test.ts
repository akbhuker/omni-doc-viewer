import { describe, it, expect, vi, beforeEach } from 'vitest'
import JSZip from 'jszip'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { hostilePptx, deckWithSlideAt, EVIL } from '../helpers/office-hostile'
import { escapeCdataBytes, cleanUntrustedPackage, BLOCKED_IMAGE_PATH } from '../../src/core/renderers/pptx/sanitize'

// A stand-in for docx-preview that emits what a hostile document can make the real one emit.
const hostileOutput = `
<style>.odv-docx-content p{margin:0}
@import url(https://evil.test/x.css);
body{background:url(https://evil.test/b.png)}</style>
<section class="odv-docx-content"><article>
  <p onclick="x()"><a href="javascript:alert(1)">js</a> <a href="https://example.com/">web</a> <a href="#bm">in</a><span id="bm"></span></p>
  <script>window.__pwn=1</script><iframe srcdoc="&lt;b&gt;x&lt;/b&gt;"></iframe>
</article></section>`

const hostileDocument = () => {
  const t = new DOMParser().parseFromString(`<body><div>${hostileOutput}</div></body>`, 'text/html')
  return t.body.firstElementChild as HTMLElement
}

const renderAsync = vi.fn(async (_data: unknown, container: HTMLElement, _styles?: unknown, _options?: Record<string, unknown>) => {
  for (const node of Array.from(hostileDocument().childNodes)) container.appendChild(node)
})
vi.mock('docx-preview', () => ({ renderAsync, defaultOptions: { h: (e: unknown) => e } }))

import { renderDocument } from '../../src/core/render'

const docxBytes = Uint8Array.from([
  0x50, 0x4b, 0x03, 0x04, ...new Array(16).fill(0), ...[...'word/document.xml'].map((c) => c.charCodeAt(0)),
])

describe('docx renderer: untrusted output', () => {
  beforeEach(() => {
    renderAsync.mockClear()
  })

  it('cleans what the engine emitted and warns once with counts', async () => {
    const container = document.createElement('div')
    const warnings: { code: string; details?: unknown }[] = []
    const result = await renderDocument({ container, source: docxBytes, onWarning: (w) => warnings.push(w) })
    expect(container.querySelector('script, iframe')).toBeNull()
    expect(container.querySelector('p')!.hasAttribute('onclick')).toBe(false)
    const links = Array.from(container.querySelectorAll('a'))
    expect(links[0]!.hasAttribute('href')).toBe(false)
    expect(links[1]!.getAttribute('rel')).toBe('noopener noreferrer')
    expect(links[2]!.getAttribute('href')).toMatch(/^#odv-docx-\d+-bm$/)
    expect(container.querySelector('span[id]')!.id).toMatch(/^odv-docx-\d+-bm$/)
    const css = container.querySelector('style')!.textContent!
    expect(css).toContain('.odv-docx-content p{margin:0}')
    expect(css).not.toMatch(/evil|body/)
    expect(warnings.map((w) => w.code)).toEqual(['docx/removed-unsafe-content'])
    expect(warnings[0]!.details).toMatchObject({ elements: 2, attributes: 1, links: 1, styles: 2 })
    result.destroy()
  })

  it('wraps the engine element factory so unresolved images are never loaded', async () => {
    const container = document.createElement('div')
    await renderDocument({ container, source: docxBytes })
    expect(renderAsync.mock.calls[0]![3]).toHaveProperty('h')
  })

  it('never lets the engine create a frame, object or embed: it gets an inert placeholder', async () => {
    const container = document.createElement('div')
    await renderDocument({ container, source: docxBytes })
    const h = renderAsync.mock.calls[0]![3]!.h as (e: unknown) => Node
    for (const elem of [{ tagName: 'iframe' }, { tagName: 'IFrame' }, { tagName: 'iframe', ns: 'http://www.w3.org/2000/svg' }, { tagName: 'object' }, { tagName: 'embed' }, { tagName: 'frame' }]) {
      const node = h(elem) as HTMLElement
      expect(node.localName, JSON.stringify(elem)).toBe('div')
      expect(node.hasAttribute('data-odv-altchunk')).toBe(true)
    }
    expect(h({ tagName: 'p' })).toEqual({ tagName: 'p' }) // everything else goes to the engine
  })

  it('fills an altChunk placeholder with inert markup, after the render', async () => {
    renderAsync.mockImplementationOnce(async (_d, container, _s, opts) => {
      const h = opts!.h as (e: unknown) => HTMLElement & { srcdoc?: string }
      const placeholder = h({ tagName: 'iframe' })
      await Promise.resolve()
      placeholder.srcdoc = '<p>chunk</p><script>window.__pwn=1</script><iframe src="https://evil.test/f"></iframe><a href="javascript:1">j</a>'
      container.appendChild(placeholder)
    })
    const container = document.createElement('div')
    await renderDocument({ container, source: docxBytes })
    expect(container.querySelector('iframe, script')).toBeNull()
    const chunk = container.querySelector('.odv-docx-altchunk')!
    expect(chunk).not.toBeNull()
    expect(chunk.hasAttribute('data-odv-altchunk')).toBe(false)
    expect(chunk.querySelector('a')?.hasAttribute('href') ?? false).toBe(false)
    expect('srcdoc' in chunk && (chunk as unknown as { srcdoc?: unknown }).srcdoc).toBeFalsy()
  })
})

const sampleDeck = () => new Uint8Array(readFileSync(join(__dirname, '../../demo/public/samples/sample.pptx')))

describe('pptx package clean-up: CDATA in parts at any path', () => {
  it.each([
    ['ppt/custom/Slide-One.xml'],
    ['ppt/slides/SLIDE1.XML'],
    ['ppt/anywhere/else/slide.dat'],
    ['content/slides/s1.part'],
  ])('escapes CDATA in a slide stored at %s', async (partName) => {
    const zip = await deckWithSlideAt(sampleDeck(), partName)
    await cleanUntrustedPackage(zip)
    const xml = await zip.file(partName)!.async('string')
    expect(xml).not.toContain('<![CDATA[')
    expect(xml).toContain('&lt;img src="https://evil.test/cdata.png"')
  })

  it('also escapes CDATA in parts the content types or relationships do not name', async () => {
    const zip = await JSZip.loadAsync(sampleDeck())
    zip.file('ppt/drawings/Whatever.XML', '<a:t xmlns:a="x"><![CDATA[<b>x</b>]]></a:t>')
    zip.file('ppt/charts/chartEx.xml', '<a:t xmlns:a="x"><![CDATA[<b>x</b>]]></a:t>')
    await cleanUntrustedPackage(zip)
    expect(await zip.file('ppt/drawings/Whatever.XML')!.async('string')).toContain('&lt;b&gt;x&lt;/b&gt;')
    expect(await zip.file('ppt/charts/chartEx.xml')!.async('string')).toContain('&lt;b&gt;x&lt;/b&gt;')
  })

  it.each([['ppt/media/slide9.xml'], ['ppt/embeddings/part.bin'], ['ppt/fonts/x.fntdata'], ['ppt/activeX/a.xml']])(
    'escapes CDATA in an XML-shaped entry even in a binary folder (%s)',
    async (name) => {
      const zip = await JSZip.loadAsync(sampleDeck())
      zip.file(name, '\ufeff  <p:sld xmlns:p="x"><a:t xmlns:a="y"><![CDATA[<img src=x onerror=alert(1)>]]></a:t></p:sld>')
      await cleanUntrustedPackage(zip)
      const xml = await zip.file(name)!.async('string')
      expect(xml).not.toContain('<![CDATA[')
      expect(xml).toContain('&lt;img src=x onerror=alert(1)&gt;')
    },
  )

  it('removes a relationships file that points outside but cannot be parsed (fail closed)', async () => {
    const zip = await JSZip.loadAsync(sampleDeck())
    const broken = '<Relationships><Relationship Id="r1" Type="x/hyperlink" Target="javascript:alert(1)" TargetMode="External"><oops></Relationships>'
    zip.file('ppt/slides/_rels/slide1.xml.rels', broken)
    const result = await cleanUntrustedPackage(zip)
    expect(zip.file('ppt/slides/_rels/slide1.xml.rels')).toBeNull()
    expect(result.changed).toBe(true)
    expect(result.externalRelationships).toBeGreaterThan(0)
  })

  it('escapes CDATA in a part with junk before its first tag (the engine skips it)', async () => {
    const zip = await JSZip.loadAsync(sampleDeck())
    zip.file('ppt/slides/slide1.xml', 'JUNK\x00\x01<p:sld xmlns:p="x"><a:t xmlns:a="y"><![CDATA[<img src=x onerror=alert(1)>]]></a:t></p:sld>')
    await cleanUntrustedPackage(zip)
    const xml = await zip.file('ppt/slides/slide1.xml')!.async('string')
    expect(xml).not.toContain('<![CDATA[')
    expect(xml).toContain('&lt;img src=x onerror=alert(1)&gt;')
  })

  it('rewrites only the CDATA bytes of a binary entry, keeping every other byte', async () => {
    const zip = await JSZip.loadAsync(sampleDeck())
    const head = [0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0xfe]
    const marker = [...new TextEncoder().encode('<![CDATA[<b>]]>')]
    const tail = [0x00, 0x80, 0xc3, 0x28, 0xff]
    zip.file('ppt/media/image9.png', new Uint8Array([...head, ...marker, ...tail]))
    const result = await cleanUntrustedPackage(zip)
    expect(result.changed).toBe(true)
    const out = Array.from(await zip.file('ppt/media/image9.png')!.async('uint8array'))
    expect(out).toEqual([...head, ...new TextEncoder().encode('&lt;b&gt;'), ...tail])
  })

  it('leaves entries without CDATA byte-for-byte unchanged', async () => {
    const zip = await JSZip.loadAsync(sampleDeck())
    const bin = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x3c, 0x21, 0x5b, 0x43, 0x44, 0x41, 0x54, 0x41]) // marker cut short
    zip.file('ppt/media/image9.png', bin)
    expect((await cleanUntrustedPackage(zip)).changed).toBe(false)
    expect(Array.from(await zip.file('ppt/media/image9.png')!.async('uint8array'))).toEqual(Array.from(bin))
  })
})

describe('pptx package clean-up', () => {
  it('points external pictures at a blank image and removes every other external relationship', async () => {
    const zip = await JSZip.loadAsync(await hostilePptx(sampleDeck()))
    const result = await cleanUntrustedPackage(zip)
    expect(result.changed).toBe(true)
    expect(result.externalRelationships).toBe(8) // 4 hyperlinks, 2 pictures (image, background), video, audio
    const rels = await zip.file('ppt/slides/_rels/slide1.xml.rels')!.async('string')
    expect(rels).not.toContain(EVIL)
    expect(rels).not.toMatch(/TargetMode/i)
    expect(rels).not.toMatch(/hyperlink|rIdVidExt|rIdAudExt|audio"/)
    expect(rels).toContain('Id="rIdImgExt"')
    expect(rels).toMatch(/Id="rIdImgExt"[^>]*Target="\.\.\/media\/imageodvblocked\.png"|Target="\.\.\/media\/imageodvblocked\.png"[^>]*Id="rIdImgExt"/)
    expect(rels).toContain('Target="../media/image1.png"') // internal media untouched
    expect(rels).toContain('Target="../media/media1.mp4"')
    expect(zip.file(BLOCKED_IMAGE_PATH)).not.toBeNull()
  })

  it('turns CDATA text into escaped text (the engine writes run text with innerHTML)', async () => {
    const zip = await JSZip.loadAsync(await hostilePptx(sampleDeck()))
    await cleanUntrustedPackage(zip)
    const slide = await zip.file('ppt/slides/slide1.xml')!.async('string')
    expect(slide).not.toContain('<![CDATA[')
    expect(slide).toContain('&lt;img src="https://evil.test/cdata.png"')
  })

  it('leaves a normal deck alone', async () => {
    const zip = await JSZip.loadAsync(sampleDeck())
    expect(await cleanUntrustedPackage(zip)).toEqual({ changed: false, externalRelationships: 0 })
    expect(zip.file(BLOCKED_IMAGE_PATH)).toBeNull()
  })

  it('treats a scheme or //host target as external even without TargetMode', async () => {
    const zip = await JSZip.loadAsync(sampleDeck())
    const path = 'ppt/slides/_rels/slide2.xml.rels'
    const rels = await zip.file(path)!.async('string')
    zip.file(
      path,
      rels.replace(
        '</Relationships>',
        '<Relationship Id="rIdA" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="//evil.test/a.png"/><Relationship Id="rIdB" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/video" Target="https://evil.test/v.mp4"/></Relationships>',
      ),
    )
    const result = await cleanUntrustedPackage(zip)
    expect(result.externalRelationships).toBe(2)
    expect(await zip.file(path)!.async('string')).not.toContain('evil.test')
  })

  it('drops a malformed rels part that mentions an external target, without failing', async () => {
    const zip = await JSZip.loadAsync(sampleDeck())
    zip.file('ppt/slides/_rels/slide1.xml.rels', '<Relationships><Relationship TargetMode="External"')
    await expect(cleanUntrustedPackage(zip)).resolves.toMatchObject({ changed: true, externalRelationships: 1 })
    expect(zip.file('ppt/slides/_rels/slide1.xml.rels')).toBeNull()
  })
})

describe('escapeCdataBytes', () => {
  const enc = (s: string) => new TextEncoder().encode(s)
  const dec = (b: Uint8Array) => new TextDecoder().decode(b)
  it('returns the same array when there is no CDATA', () => {
    const b = enc('<a>x</a>')
    expect(escapeCdataBytes(b)).toBe(b)
  })
  it('escapes several sections and keeps multi-byte UTF-8 intact', () => {
    expect(dec(escapeCdataBytes(enc('ü<a><![CDATA[a<b>&c]]></a><![CDATA[é>]]>€')))).toBe('ü<a>a&lt;b&gt;&amp;c</a>é&gt;€')
  })
  const refused = (b: Uint8Array) => {
    try {
      escapeCdataBytes(b)
    } catch (e) {
      return (e as { code?: string }).code
    }
    return 'accepted'
  }
  it('refuses an unterminated section', () => {
    expect(refused(enc('<a><![CDATA[<script>'))).toBe('PPTX_UNSAFE')
  })
  it('refuses sections arranged so that removing them forms a new marker', () => {
    expect(refused(enc('<a><!<![CDATA[]]>[CDATA[<img src=x onerror=alert(1)>]]></a>'))).toBe('PPTX_UNSAFE')
    expect(refused(enc('<a><![CDATA[x]]><![CDATA[y]]></a>'))).toBe('accepted') // adjacent sections are fine
  })
  it('never returns a CDATA marker', () => {
    for (const s of ['<![CDATA[<![CDATA[]]>', '<!<![CDATA[]]>[CDATA[x]]>', '<<![CDATA[]]>![CDATA[x]]>', 'a<![CDATA[b]]>c']) {
      try {
        expect(dec(escapeCdataBytes(enc(s)))).not.toContain('<![CDATA[')
      } catch (e) {
        expect((e as { code?: string }).code).toBe('PPTX_UNSAFE')
      }
    }
  })
  it('refuses output beyond the size cap instead of building it', () => {
    const big = new Uint8Array(17 * 1024 * 1024 + 12)
    big.set(enc('<![CDATA['))
    big.fill(0x3c, 9, big.length - 3) // 17 MB of '<' grows 4x past 64 MB
    big.set(enc(']]>'), big.length - 3)
    expect(refused(big)).toBe('PPTX_UNSAFE')
  })
})
