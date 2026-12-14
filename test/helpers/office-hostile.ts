/**
 * Hostile Word / PowerPoint files for the security tests. Everything is built
 * with JSZip (environment-agnostic) so the same builders serve the audit in a
 * real browser and unit tests of the cleanup helpers.
 */
import JSZip from 'jszip'

export const EVIL = 'https://evil.test'

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const REL_NS = 'http://schemas.openxmlformats.org/package/2006/relationships'
const T = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'

export interface RelSpec {
  id: string
  type: string
  target: string
  external?: boolean
}

const relsXml = (rels: RelSpec[]) =>
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="${REL_NS}">${rels
    .map(
      (r) =>
        `<Relationship Id="${r.id}" Type="${r.type}" Target="${escapeXmlAttr(r.target)}"${r.external ? ' TargetMode="External"' : ''}/>`,
    )
    .join('')}</Relationships>`

export const escapeXmlAttr = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
export const escapeXmlText = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

export const PNG_1X1 = Uint8Array.from(
  atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==')
    .split('')
    .map((c) => c.charCodeAt(0)),
)

export interface DocxSpec {
  /** Markup placed inside `<w:body>` (before the section properties). */
  body: string
  /** Relationships of word/document.xml. */
  rels?: RelSpec[]
  /** word/styles.xml inner markup (inside `<w:styles>`). */
  styles?: string
  /** word/numbering.xml inner markup (inside `<w:numbering>`). */
  numbering?: string
  numberingRels?: RelSpec[]
  /** word/fontTable.xml inner markup and its relationships. */
  fontTable?: string
  fontTableRels?: RelSpec[]
  /** word/settings.xml inner markup and its relationships. */
  settings?: string
  settingsRels?: RelSpec[]
  /** Extra package entries (e.g. word/media/x.svg, word/afchunk.html). */
  files?: Record<string, string | Uint8Array>
  /** Extra `<Default>` / `<Override>` entries for [Content_Types].xml. */
  contentTypes?: string
}

export const REL = {
  hyperlink: `${T}/hyperlink`,
  image: `${T}/image`,
  styles: `${T}/styles`,
  numbering: `${T}/numbering`,
  fontTable: `${T}/fontTable`,
  font: `${T}/font`,
  settings: `${T}/settings`,
  attachedTemplate: `${T}/attachedTemplate`,
  oleObject: `${T}/oleObject`,
  afChunk: `${T}/aFChunk`,
  officeDocument: `${T}/officeDocument`,
}

/** Build a minimal `.docx` whose parts the caller controls. */
export async function buildDocx(spec: DocxSpec): Promise<Uint8Array> {
  const zip = new JSZip()
  const hasStyles = spec.styles !== undefined
  const overrides = (part: string, type: string) => `<Override PartName="/${part}" ContentType="${type}"/>`
  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Default Extension="png" ContentType="image/png"/>
<Default Extension="svg" ContentType="image/svg+xml"/>
<Default Extension="html" ContentType="text/html"/>
${overrides('word/document.xml', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml')}
${hasStyles ? overrides('word/styles.xml', 'application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml') : ''}
${spec.numbering ? overrides('word/numbering.xml', 'application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml') : ''}
${spec.fontTable ? overrides('word/fontTable.xml', 'application/vnd.openxmlformats-officedocument.wordprocessingml.fontTable+xml') : ''}
${spec.settings ? overrides('word/settings.xml', 'application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml') : ''}
${spec.contentTypes ?? ''}
</Types>`,
  )
  zip.file('_rels/.rels', relsXml([{ id: 'rId1', type: REL.officeDocument, target: 'word/document.xml' }]))

  const docRels: RelSpec[] = [...(spec.rels ?? [])]
  if (hasStyles) docRels.push({ id: 'rIdStyles', type: REL.styles, target: 'styles.xml' })
  if (spec.numbering) docRels.push({ id: 'rIdNum', type: REL.numbering, target: 'numbering.xml' })
  if (spec.fontTable) docRels.push({ id: 'rIdFonts', type: REL.fontTable, target: 'fontTable.xml' })
  if (spec.settings) docRels.push({ id: 'rIdSettings', type: REL.settings, target: 'settings.xml' })
  zip.file('word/_rels/document.xml.rels', relsXml(docRels))
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="${W}" xmlns:r="${R}" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w10="urn:schemas-microsoft-com:office:word"><w:body>${spec.body}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr></w:body></w:document>`,
  )
  if (hasStyles) {
    zip.file('word/styles.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="${W}">${spec.styles}</w:styles>`)
  }
  if (spec.numbering) {
    zip.file('word/numbering.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:numbering xmlns:w="${W}" xmlns:r="${R}" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">${spec.numbering}</w:numbering>`)
    if (spec.numberingRels) zip.file('word/_rels/numbering.xml.rels', relsXml(spec.numberingRels))
  }
  if (spec.fontTable) {
    zip.file('word/fontTable.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:fonts xmlns:w="${W}" xmlns:r="${R}">${spec.fontTable}</w:fonts>`)
    if (spec.fontTableRels) zip.file('word/_rels/fontTable.xml.rels', relsXml(spec.fontTableRels))
  }
  if (spec.settings) {
    zip.file('word/settings.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:settings xmlns:w="${W}" xmlns:r="${R}">${spec.settings}</w:settings>`)
    if (spec.settingsRels) zip.file('word/_rels/settings.xml.rels', relsXml(spec.settingsRels))
  }
  for (const [path, data] of Object.entries(spec.files ?? {})) zip.file(path, data)
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' })
}

/** `<w:p>` with one plain run. */
export const wp = (text: string, rPr = '', pPr = '') =>
  `<w:p>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ''}<w:r>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ''}<w:t xml:space="preserve">${escapeXmlText(text)}</w:t></w:r></w:p>`

/** Inline picture drawing whose blip uses `r:embed` (or `r:link`). */
export const drawing = (rid: string, attr: 'embed' | 'link' = 'embed', docPr = 'id="1" name="Picture 1" descr="alt"') =>
  `<w:r><w:drawing><wp:inline><wp:extent cx="952500" cy="952500"/><wp:docPr ${docPr}/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="0" name="x"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:${attr}="${rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="952500" cy="952500"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`

/** A document that exercises every vector the audit is about. */
export async function hostileDocx(): Promise<Uint8Array> {
  const body = [
    wp('plain paragraph KEEP-ME'),
    // --- hyperlinks via relationships ---
    ...['js', 'vb', 'data', 'file', 'https', 'mail', 'ftp', 'tel'].map(
      (k) => `<w:p><w:hyperlink r:id="rIdL_${k}"><w:r><w:t>link-${k}</w:t></w:r></w:hyperlink></w:p>`,
    ),
    `<w:p><w:bookmarkStart w:id="7" w:name="bm1"/><w:r><w:t>target</w:t></w:r><w:bookmarkEnd w:id="7"/></w:p>`,
    `<w:p><w:hyperlink w:anchor="bm1"><w:r><w:t>link-anchor</w:t></w:r></w:hyperlink></w:p>`,
    `<w:p><w:hyperlink w:anchor="x&quot; onclick=&quot;window.__pwn=1"><w:r><w:t>link-badanchor</w:t></w:r></w:hyperlink></w:p>`,
    // --- HYPERLINK field codes ---
    `<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> HYPERLINK "javascript:window.__pwn=2" </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>field-js</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>`,
    // --- images ---
    `<w:p>${drawing('rIdImgExt')}</w:p>`,
    `<w:p>${drawing('rIdImgExt', 'link')}</w:p>`,
    `<w:p>${drawing('rIdImgOk')}</w:p>`,
    `<w:p>${drawing('rIdImgSvg')}</w:p>`,
    `<w:p>${drawing('rIdImgOk', 'embed', 'id="2" name="p2" descr="&lt;img src=x onerror=window.__pwn=3&gt;" title="&quot; onmouseover=&quot;window.__pwn=4"')}</w:p>`,
    // --- VML picture with an external image ---
    `<w:p><w:r><w:pict><v:shape id="s1" style="width:50pt;height:50pt;background:url(${EVIL}/vml-style.png)" type="#t"><v:imagedata r:id="rIdImgExt" o:title="t"/></v:shape></w:pict></w:r></w:p>`,
    // --- raw HTML in text ---
    wp('<img src=x onerror="window.__pwn=5"> <script>window.__pwn=6</script> <b>bold?</b>'),
    // --- CSS breakouts via run properties ---
    wp('css-font', `<w:rFonts w:ascii="Arial;}body{background:url(${EVIL}/font.png)}.x{" w:hAnsi="Arial"/>`),
    wp('css-color', `<w:color w:val="red;background:url(${EVIL}/color.png)"/>`),
    wp('css-size', `<w:sz w:val="24;background:url(${EVIL}/size.png)"/>`),
    wp('css-shd', `<w:shd w:val="clear" w:fill="url(${EVIL}/shd.png)"/>`),
    wp('css-pstyle', '', `<w:pStyle w:val="Evil"/>`),
    // --- altChunk (html) ---
    `<w:altChunk r:id="rIdAlt"/>`,
  ].join('')

  const rels: RelSpec[] = [
    { id: 'rIdL_js', type: REL.hyperlink, target: 'javascript:window.__pwn=10', external: true },
    { id: 'rIdL_vb', type: REL.hyperlink, target: 'vbscript:msgbox(1)', external: true },
    { id: 'rIdL_data', type: REL.hyperlink, target: 'data:text/html,<script>window.__pwn=11</script>', external: true },
    { id: 'rIdL_file', type: REL.hyperlink, target: 'file:///etc/passwd', external: true },
    { id: 'rIdL_https', type: REL.hyperlink, target: 'https://example.com/page', external: true },
    { id: 'rIdL_mail', type: REL.hyperlink, target: 'mailto:a@b.c', external: true },
    { id: 'rIdL_ftp', type: REL.hyperlink, target: 'ftp://evil.test/x', external: true },
    { id: 'rIdL_tel', type: REL.hyperlink, target: 'tel:123', external: true },
    { id: 'rIdImgExt', type: REL.image, target: `${EVIL}/remote.png`, external: true },
    { id: 'rIdImgOk', type: REL.image, target: 'media/ok.png' },
    { id: 'rIdImgSvg', type: REL.image, target: 'media/evil.svg' },
    { id: 'rIdAlt', type: REL.afChunk, target: 'afchunk.html' },
  ]

  const styles = `<w:style w:type="paragraph" w:styleId="Evil"><w:name w:val="Evil;}body{background:url(${EVIL}/style-name.png)}"/><w:rPr><w:rFonts w:ascii="Evil&quot;;}x{background:url(${EVIL}/style-font.png)"/><w:color w:val="00ff00"/></w:rPr></w:style>`

  const numbering = `<w:numPicBullet w:numPicBulletId="0"><w:pict><v:shape id="b" type="#t"><v:imagedata r:id="rIdNumImg" o:title="b"/></v:shape></w:pict></w:numPicBullet><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="&quot;;}body{background:url(${EVIL}/num-text.png)}x{content:&quot;"/><w:lvlPicBulletId w:val="0"/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>`

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" onload="window.__pwn=12"><script>window.__pwn=13</script><image href="${EVIL}/svg-inner.png" width="5" height="5"/></svg>`
  return buildDocx({
    body,
    rels,
    styles,
    numbering,
    numberingRels: [{ id: 'rIdNumImg', type: REL.image, target: `${EVIL}/num-bullet.png`, external: true }],
    settings: `<w:attachedTemplate r:id="rIdTpl"/>`,
    settingsRels: [{ id: 'rIdTpl', type: REL.attachedTemplate, target: `${EVIL}/template.dotm`, external: true }],
    fontTable: `<w:font w:name="Evil"><w:embedRegular r:id="rIdFont" w:fontKey="{00000000-0000-0000-0000-000000000000}"/></w:font>`,
    fontTableRels: [{ id: 'rIdFont', type: REL.font, target: `${EVIL}/font.odttf`, external: true }],
    files: {
      'word/media/ok.png': PNG_1X1,
      'word/media/evil.svg': svg,
      'word/afchunk.html': `<html><body><p>alt-chunk text</p><img src="${EVIL}/altchunk.png"><script>window.__pwn=14</script></body></html>`,
    },
  })
}

// ---------------------------------------------------------------------------
// PPTX
// ---------------------------------------------------------------------------

const A = 'http://schemas.openxmlformats.org/drawingml/2006/main'
const PREL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'

const shape = (id: number, x: number, y: number, paragraphs: string, extra = '') =>
  `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="S${id}" ${extra}/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="6000000" cy="400000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/>${paragraphs}</p:txBody></p:sp>`

const para = (runs: string) => `<a:p>${runs}</a:p>`
const run = (text: string, rPr = '') => `<a:r><a:rPr lang="en-US" sz="1800">${rPr}</a:rPr><a:t>${text}</a:t></a:r>`

const pic = (id: number, x: number, y: number, blip: string, nvPr = '', descr = 'alt') =>
  `<p:pic><p:nvPicPr><p:cNvPr id="${id}" name="Pic${id}" descr="${descr}"/><p:cNvPicPr/><p:nvPr>${nvPr}</p:nvPr></p:nvPicPr><p:blipFill>${blip}<a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="800000" cy="800000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`

/**
 * Shape 31 (a picture with only `r:link`, no `r:embed`) makes pptx-preview fail
 * outright, so it is skipped unless asked for.
 *
 * Take the stock sample deck and add hostile content to slide 1 (shapes with
 * markup-looking text, hyperlinks, external pictures/media, CSS-looking
 * font/colour values, an external slide background).
 */
export async function hostilePptx(sample: Uint8Array, skip: number[] = [31]): Promise<Uint8Array> {
  const zip = await JSZip.loadAsync(sample)
  const slidePath = 'ppt/slides/slide1.xml'
  const relsPath = 'ppt/slides/_rels/slide1.xml.rels'
  let xml = await zip.file(slidePath)!.async('string')
  let rels = await zip.file(relsPath)!.async('string')

  const hl = (id: string) => `<a:hlinkClick r:id="${id}"/>`
  const shapes = [
    shape(20, 100000, 100000, para(run('&lt;img src="https://evil.test/text-img.png" onerror="window.__pwn=1"&gt; PPTX-RAW')), ''),
    shape(21, 100000, 600000, para(run('&lt;b&gt;bold?&lt;/b&gt; &amp;amp; &amp;lt;i&amp;gt; &lt;svg onload="window.__pwn=2"&gt;&lt;/svg&gt;'))),
    shape(22, 100000, 1100000, para(run('<![CDATA[<img src="https://evil.test/cdata.png" onerror="window.__pwn=3">]]>'))),
    // hyperlinks
    shape(
      23,
      100000,
      1600000,
      para(
        run('link-js', hl('rIdH1')) +
          run('link-ppaction', hl('rIdH2')) +
          run('link-jump', `<a:hlinkClick r:id="" action="ppaction://hlinksldjump"/>`) +
          run('link-https', hl('rIdH3')) +
          run('link-file', hl('rIdH4')),
      ),
    ),
    // CSS-looking values
    shape(
      24,
      100000,
      2100000,
      para(
        run(
          'css-font',
          `<a:solidFill><a:srgbClr val="red;background:url(https://evil.test/color.png)"/></a:solidFill><a:latin typeface="Arial;}body{background:url(https://evil.test/font.png)}.x{"/><a:ea typeface="x&quot; onmouseover=&quot;window.__pwn=4"/>`,
        ),
      ),
      'descr="&lt;img src=x onerror=window.__pwn=5&gt;"',
    ),
    // pictures
    pic(30, 100000, 2700000, `<a:blip r:embed="rIdImgExt"/>`),
    pic(31, 1100000, 2700000, `<a:blip r:link="rIdImgExt"/>`),
    pic(32, 2100000, 2700000, `<a:blip r:embed="rIdImgOk"/>`, '', '&lt;img src=x onerror=window.__pwn=6&gt;'),
    pic(33, 3100000, 2700000, `<a:blip r:embed="rIdImgSvg"/>`),
    pic(34, 4100000, 2700000, `<a:blip r:embed="rIdImgOk"/>`, `<a:videoFile r:link="rIdVidExt"/>`),
    pic(35, 5100000, 2700000, `<a:blip r:embed="rIdImgOk"/>`, `<a:audioFile r:link="rIdAudExt"/>`),
    pic(36, 6100000, 2700000, `<a:blip r:embed="rIdImgOk"/>`, `<a:videoFile r:link="rIdVidLocal"/>`),
  ]
    .filter((x) => !skip.some((n) => x.includes(`cNvPr id="${n}"`)))
    .join('')
  xml = xml.replace('</p:spTree>', `${shapes}</p:spTree>`)
  // External slide background picture.
  xml = xml.replace(/<p:bg>[\s\S]*?<\/p:bg>/, '<p:bg><p:bgPr><a:blipFill><a:blip r:embed="rIdBgExt"/><a:stretch><a:fillRect/></a:stretch></a:blipFill></p:bgPr></p:bg>')

  const rel = (id: string, type: string, target: string, external = false) =>
    `<Relationship Id="${id}" Type="${PREL}/${type}" Target="${escapeXmlAttr(target)}"${external ? ' TargetMode="External"' : ''}/>`
  rels = rels.replace(
    '</Relationships>',
    [
      rel('rIdH1', 'hyperlink', 'javascript:window.__pwn=20', true),
      rel('rIdH2', 'hyperlink', 'ppaction://program', true),
      rel('rIdH3', 'hyperlink', 'https://example.com/ok', true),
      rel('rIdH4', 'hyperlink', 'file:///etc/passwd', true),
      rel('rIdImgExt', 'image', `${EVIL}/remote.png`, true),
      rel('rIdBgExt', 'image', `${EVIL}/bg.png`, true),
      rel('rIdImgOk', 'image', '../media/image1.png'),
      rel('rIdImgSvg', 'image', '../media/image2.svg'),
      rel('rIdVidExt', 'video', `${EVIL}/movie.mp4`, true),
      rel('rIdAudExt', 'audio', `${EVIL}/sound.mp3`, true),
      rel('rIdVidLocal', 'video', '../media/media1.mp4'),
      '</Relationships>',
    ].join(''),
  )
  zip.file(slidePath, xml)
  zip.file(relsPath, rels)
  zip.file('ppt/media/image1.png', PNG_1X1)
  zip.file('ppt/media/image2.svg', `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" onload="window.__pwn=30"><script>window.__pwn=31</script></svg>`)
  zip.file('ppt/media/media1.mp4', new Uint8Array(32))
  let ct = await zip.file('[Content_Types].xml')!.async('string')
  for (const [ext, type] of [['png', 'image/png'], ['svg', 'image/svg+xml'], ['mp4', 'video/mp4']] as const) {
    if (!new RegExp(`Extension="${ext}"`).test(ct)) ct = ct.replace(/(<Types[^>]*>)/, `$1<Default Extension="${ext}" ContentType="${type}"/>`)
  }
  zip.file('[Content_Types].xml', ct)
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' })
}

export const CDATA_TEXT = '<img src="https://evil.test/cdata.png" onerror="window.__pwn=3">'

/** A deck whose slide lives at a path the engine finds only through [Content_Types].xml and presentation.xml.rels. */
export async function deckWithSlideAt(sample: Uint8Array, partName: string): Promise<JSZip> {
  const zip = await JSZip.loadAsync(sample)
  const slide = (await zip.file('ppt/slides/slide1.xml')!.async('string')).replace(
    '</p:spTree>',
    `<p:sp><p:nvSpPr><p:cNvPr id="90" name="x"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:p><a:r><a:t><![CDATA[${CDATA_TEXT}]]></a:t></a:r></a:p></p:txBody></p:sp></p:spTree>`,
  )
  const rels = await zip.file('ppt/slides/_rels/slide1.xml.rels')!.async('string')
  zip.remove('ppt/slides/slide1.xml')
  zip.remove('ppt/slides/_rels/slide1.xml.rels')
  const dir = partName.slice(0, partName.lastIndexOf('/'))
  const file = partName.slice(partName.lastIndexOf('/') + 1)
  zip.file(partName, slide)
  zip.file(`${dir}/_rels/${file}.rels`, rels.replace('../slideLayouts/', '../ppt/slideLayouts/').replace('../notesSlides/', '../ppt/notesSlides/'))
  const ct = await zip.file('[Content_Types].xml')!.async('string')
  zip.file('[Content_Types].xml', ct.replace('/ppt/slides/slide1.xml', '/' + partName))
  const pres = await zip.file('ppt/_rels/presentation.xml.rels')!.async('string')
  zip.file('ppt/_rels/presentation.xml.rels', pres.replace('slides/slide1.xml', partName.replace(/^ppt\//, '')))
  return zip
}


export { A as DRAWINGML_NS }
