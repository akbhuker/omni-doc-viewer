/**
 * Programmatic document builders shared by `scripts/make-samples.mjs` (demo
 * samples) and `scripts/make-fixtures.mjs` (test fixtures). Everything is
 * generated — no hand-made binaries are checked in — so files are
 * reproducible and inspectable, and every renderer gets exercised.
 */
import { deflateSync } from 'node:zlib'
import JSZip from 'jszip'
import * as XLSX from '@e965/xlsx'
import PptxGenJS from 'pptxgenjs'

// ---------------------------------------------------------------------------
// PDF — hand-crafted minimal 1-page PDF (no dependency). pdf.js renders it.
// ---------------------------------------------------------------------------
export function makePdf() {
  const lines = [
    'BT',
    '/F1 24 Tf',
    '72 720 Td',
    '(omni-doc-viewer) Tj',
    '0 -36 Td',
    '/F1 14 Tf',
    '(A sample PDF rendered 100% client-side.) Tj',
    '0 -22 Td',
    '(No server. No Microsoft iframe. No API keys.) Tj',
    'ET',
  ].join('\n')

  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${lines.length} >>\nstream\n${lines}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]

  let body = '%PDF-1.4\n'
  const offsets = []
  objs.forEach((o, i) => {
    offsets.push(body.length)
    body += `${i + 1} 0 obj\n${o}\nendobj\n`
  })
  const xrefStart = body.length
  body += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`
  for (const off of offsets) {
    body += `${String(off).padStart(10, '0')} 00000 n \n`
  }
  body +=
    `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\n` +
    `startxref\n${xrefStart}\n%%EOF`
  return Buffer.from(body, 'latin1')
}

// ---------------------------------------------------------------------------
// XLSX — SheetJS, two sheets.
// ---------------------------------------------------------------------------
export function makeXlsx() {
  const wb = XLSX.utils.book_new()
  // Store a cached value alongside the formula so the HTML preview (which shows
  // the cached value, not a computed one) still displays the total.
  const rows = [
    ['North', 120, 150, 170, 200],
    ['South', 90, 110, 130, 160],
    ['East', 60, 80, 95, 120],
    ['West', 140, 130, 160, 190],
  ]
  const sales = XLSX.utils.aoa_to_sheet([
    ['Region', 'Q1', 'Q2', 'Q3', 'Q4', 'Total'],
    ...rows.map((r, i) => {
      const nums = r.slice(1)
      const row = i + 2
      return [r[0], ...nums, { t: 'n', f: `SUM(B${row}:E${row})`, v: nums.reduce((a, b) => a + b, 0) }]
    }),
  ])
  XLSX.utils.book_append_sheet(wb, sales, 'Sales')

  const team = XLSX.utils.aoa_to_sheet([
    ['Name', 'Role', 'Start'],
    ['Ada', 'Engineer', '2021-03-01'],
    ['Linus', 'Maintainer', '2019-08-15'],
    ['Grace', 'Architect', '2020-01-10'],
  ])
  XLSX.utils.book_append_sheet(wb, team, 'Team')

  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' })
}

// ---------------------------------------------------------------------------
// DOCX — minimal valid OOXML built with JSZip. docx-preview renders it.
// ---------------------------------------------------------------------------
export async function makeDocx() {
  const zip = new JSZip()

  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`,
  )

  zip.folder('_rels').file(
    '.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`,
  )

  const para = (text, opts = {}) => {
    const { bold, size, heading } = opts
    const rPr =
      bold || size
        ? `<w:rPr>${bold ? '<w:b/>' : ''}${size ? `<w:sz w:val="${size}"/>` : ''}</w:rPr>`
        : ''
    const pPr = heading ? `<w:pPr><w:pStyle w:val="Heading1"/></w:pPr>` : ''
    return `<w:p>${pPr}<w:r>${rPr}<w:t xml:space="preserve">${text}</w:t></w:r></w:p>`
  }

  zip.folder('word').file(
    'document.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    ${para('omni-doc-viewer', { bold: true, size: 48 })}
    ${para('A sample Word document rendered entirely in the browser.', { size: 28 })}
    ${para('')}
    ${para('It supports headings, bold text, and paragraphs — parsed from the', { size: 22 })}
    ${para('OOXML and turned into semantic HTML by docx-preview. No server, no', { size: 22 })}
    ${para('Microsoft Office Online iframe, and no public URL required.', { size: 22 })}
    ${para('')}
    ${para('Drop your own .docx onto the demo to try it.', { bold: true, size: 22 })}
    <w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr>
  </w:body>
</w:document>`,
  )

  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
}

// ---------------------------------------------------------------------------
// PPTX — pptxgenjs produces a complete, valid presentation.
// ---------------------------------------------------------------------------
export async function makePptx() {
  const pptx = new PptxGenJS()
  // Use the built-in widescreen layout. A custom defineLayout() makes pptxgenjs
  // emit a phantom second slideMaster reference in [Content_Types].xml that some
  // lightweight readers (incl. pptx-preview) choke on — keep it standard.
  pptx.layout = 'LAYOUT_WIDE' // 13.33in x 7.5in (16:9)

  const s1 = pptx.addSlide()
  s1.background = { color: '0F172A' }
  s1.addText('omni-doc-viewer', {
    x: 0.5, y: 2.6, w: 12.33, h: 1.2, fontSize: 48, bold: true, color: 'FFFFFF', align: 'center',
  })
  s1.addText('One viewer for PDF, Word, Excel & PowerPoint', {
    x: 0.5, y: 3.9, w: 12.33, h: 0.6, fontSize: 22, color: '93C5FD', align: 'center',
  })
  s1.addText('100% client-side - offline - no API keys', {
    x: 0.5, y: 4.6, w: 12.33, h: 0.5, fontSize: 15, color: '94A3B8', align: 'center',
  })

  const s2 = pptx.addSlide()
  s2.addText('Supported formats', { x: 0.7, y: 0.6, w: 12, h: 0.9, fontSize: 32, bold: true, color: '0F172A' })
  s2.addText(
    [
      { text: 'PDF', options: { bullet: true, fontSize: 20 } },
      { text: 'Word (.docx)', options: { bullet: true, fontSize: 20 } },
      { text: 'Excel (.xlsx / .xls)', options: { bullet: true, fontSize: 20 } },
      { text: 'PowerPoint (.pptx)', options: { bullet: true, fontSize: 20 } },
    ],
    { x: 1.0, y: 2.0, w: 11, h: 4, color: '1E293B', lineSpacingMultiple: 1.5 },
  )

  // pptxgenjs writes to file via Node; ask for an arraybuffer/nodebuffer.
  const raw = await pptx.write({ outputType: 'nodebuffer' })
  return sanitizePptx(raw)
}

/**
 * pptxgenjs 4.x declares a phantom `slideMaster2.xml` in [Content_Types].xml
 * that it never writes. Strict apps ignore it, but lightweight readers (e.g.
 * pptx-preview) try to load every declared part and abort when one is missing —
 * leaving zero slides. Strip any Override whose target part isn't in the zip.
 */
export async function sanitizePptx(buf) {
  const zip = await JSZip.loadAsync(buf)
  const present = new Set(
    Object.keys(zip.files).filter((f) => !zip.files[f].dir).map((f) => '/' + f),
  )
  const removed = []
  let ct = await zip.file('[Content_Types].xml').async('string')
  ct = ct.replace(/<Override\b[^>]*PartName="([^"]+)"[^>]*\/>/g, (m, part) => {
    if (present.has(part)) return m
    removed.push(part)
    return ''
  })
  if (removed.length) {
    zip.file('[Content_Types].xml', ct)
    console.log('  pptx: stripped phantom Content_Types overrides:', removed.join(', '))
  }
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
}

// ---------------------------------------------------------------------------
// Plain-text formats — Markdown, CSV, and an SVG image. No deps; just bytes.
// ---------------------------------------------------------------------------
export const SAMPLE_MD = `# omni-doc-viewer

A **drop-in document viewer** that runs entirely in the browser.

## Features
- PDF with a selectable, searchable text layer
- Word, Excel, PowerPoint
- Images, Markdown, CSV and plain text

> No server. No Microsoft iframe. No API keys.

| Format | Engine |
|---|---|
| PDF | pdf.js |
| Markdown | marked |
`

export const SAMPLE_CSV = `Name,Role,Format,Client-side
Alice,Engineer,PDF,yes
Bob,Designer,"Word, Excel",yes
Carol,PM,PowerPoint,yes
Dan,Analyst,"CSV, Markdown",yes
`

export const SAMPLE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360">
  <rect width="640" height="360" fill="#0f172a"/>
  <circle cx="320" cy="150" r="80" fill="#3b82f6"/>
  <text x="320" y="272" font-family="system-ui, sans-serif" font-size="28" fill="#fff" text-anchor="middle">omni-doc-viewer · SVG</text>
</svg>
`


// ---------------------------------------------------------------------------
// PPTX with a native chart — exercises the engine's chart path (echarts), so a
// dependency override on echarts is caught by the browser tests if it breaks.
// ---------------------------------------------------------------------------
export async function makeChartPptx() {
  const pptx = new PptxGenJS()
  pptx.layout = 'LAYOUT_WIDE'
  const s = pptx.addSlide()
  s.addText('Quarterly sales', { x: 0.5, y: 0.3, w: 12, h: 0.8, fontSize: 28, bold: true })
  s.addChart(
    pptx.ChartType.bar,
    [
      { name: 'North', labels: ['Q1', 'Q2', 'Q3', 'Q4'], values: [120, 150, 170, 200] },
      { name: 'South', labels: ['Q1', 'Q2', 'Q3', 'Q4'], values: [90, 110, 130, 160] },
    ],
    { x: 0.5, y: 1.3, w: 12, h: 5.5, barDir: 'col', showLegend: true },
  )
  const raw = await pptx.write({ outputType: 'nodebuffer' })
  return sanitizePptx(raw)
}

// ---------------------------------------------------------------------------
// PDF fixtures built with pdfkit (dev dependency): encryption, many pages, links.
// ---------------------------------------------------------------------------
async function pdfkitToBuffer(build) {
  const { default: PDFDocument } = await import('pdfkit')
  return new Promise((resolve, reject) => {
    const doc = build(PDFDocument)
    const chunks = []
    doc.on('data', (c) => chunks.push(c))
    doc.on('end', () => resolve(Buffer.concat(chunks)))
    doc.on('error', reject)
    doc.end()
  })
}

/** A one-page PDF that requires the user password "secret" to open. */
export function makePasswordPdf() {
  return pdfkitToBuffer((PDFDocument) => {
    const doc = new PDFDocument({ userPassword: 'secret', ownerPassword: 'owner', pdfVersion: '1.7' })
    doc.fontSize(24).text('Protected document', 72, 72)
    doc.fontSize(12).text('You needed the password "secret" to read this.', 72, 120)
    return doc
  })
}

/** A PDF with `count` pages, each labelled with its page number. */
export function makeManyPagesPdf(count = 200) {
  return pdfkitToBuffer((PDFDocument) => {
    const doc = new PDFDocument({ autoFirstPage: false })
    for (let i = 1; i <= count; i++) {
      doc.addPage({ size: i % 10 === 0 ? 'A5' : 'LETTER' })
      doc.fontSize(20).text(`Page ${i} of ${count}`, 72, 72)
    }
    return doc
  })
}

/** A two-page PDF with an external link on page 1 and an internal link to page 2. */
export function makeLinksPdf() {
  return pdfkitToBuffer((PDFDocument) => {
    const doc = new PDFDocument()
    doc.fontSize(16).text('External link: example.com', 72, 72)
    doc.link(72, 72, 250, 20, 'https://example.com/')
    doc.text('Internal link: go to page 2', 72, 120)
    doc.goTo(72, 120, 250, 20, 'page2')
    doc.addPage()
    doc.addNamedDestination('page2')
    doc.fontSize(16).text('This is page 2', 72, 72)
    return doc
  })
}

/**
 * A two-page fillable form (pdf-lib, a dev dependency) with one field of every kind the viewer supports.
 * Page 1: `fullName` (text, required), `email` (text), `subscribe` (checkbox, checked), `plan` (radio: free /
 * pro / team, "pro" selected), `comments` (multiline).
 * Page 2: `country` (drop-down), `interests` (multi-select list), `agree` (checkbox), `reference` (read-only
 * text), `hostile` (text whose value is HTML: it must be shown as text, never run).
 */
export async function makeFormPdf() {
  const { PDFDocument, PDFHexString, StandardFonts, rgb } = await import('pdf-lib')
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const form = doc.getForm()
  const label = (page, text, y) => page.drawText(text, { x: 50, y: y + 5, size: 12, font, color: rgb(0, 0, 0) })
  const box = { x: 200, width: 220, height: 22, borderWidth: 1 }

  const p1 = doc.addPage([612, 792])
  p1.drawText('Form fixture, page 1', { x: 50, y: 740, size: 20, font })
  label(p1, 'Full name', 690)
  const fullName = form.createTextField('fullName')
  fullName.enableRequired()
  fullName.addToPage(p1, { ...box, y: 690 })
  fullName.setFontSize(12)
  label(p1, 'Email', 650)
  const email = form.createTextField('email')
  email.addToPage(p1, { ...box, y: 650 })
  email.setFontSize(12)
  label(p1, 'Subscribe', 610)
  const subscribe = form.createCheckBox('subscribe')
  subscribe.addToPage(p1, { x: 200, y: 610, width: 20, height: 20, borderWidth: 1 })
  subscribe.check()
  label(p1, 'Plan', 570)
  const plan = form.createRadioGroup('plan')
  plan.addOptionToPage('free', p1, { x: 200, y: 570, width: 20, height: 20, borderWidth: 1 })
  plan.addOptionToPage('pro', p1, { x: 260, y: 570, width: 20, height: 20, borderWidth: 1 })
  plan.addOptionToPage('team', p1, { x: 320, y: 570, width: 20, height: 20, borderWidth: 1 })
  plan.select('pro')
  label(p1, 'Comments', 480)
  const comments = form.createTextField('comments')
  comments.enableMultiline()
  comments.addToPage(p1, { x: 200, y: 440, width: 300, height: 80, borderWidth: 1 })
  comments.setFontSize(12)

  // A NoRotate sticky note with an appearance (a red square): pdf.js draws it on a canvas of its own when forms are on.
  const noteAppearance = doc.context.register(
    doc.context.stream('1 0 0 rg 0 0 40 40 re f', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 40, 40], Resources: {} }),
  )
  p1.node.addAnnot(
    doc.context.register(
      doc.context.obj({
        Type: 'Annot',
        Subtype: 'Text',
        Rect: [500, 700, 540, 740],
        F: 4 + 16, // print + no-rotate
        Name: 'Note',
        Contents: PDFHexString.fromText('Sticky note'),
        AP: { N: noteAppearance },
      }),
    ),
  )

  const p2 = doc.addPage([612, 792])
  p2.drawText('Form fixture, page 2', { x: 50, y: 740, size: 20, font })
  label(p2, 'Country', 690)
  const country = form.createDropdown('country')
  country.addOptions(['Austria', 'Belgium', 'Chile'])
  country.addToPage(p2, { ...box, y: 690 })
  country.setFontSize(12)
  label(p2, 'Interests', 600)
  const interests = form.createOptionList('interests')
  interests.addOptions(['Music', 'Sports', 'Travel'])
  interests.enableMultiselect()
  interests.addToPage(p2, { x: 200, y: 570, width: 160, height: 60, borderWidth: 1 })
  interests.setFontSize(12)
  label(p2, 'I agree', 530)
  const agree = form.createCheckBox('agree')
  agree.addToPage(p2, { x: 200, y: 530, width: 20, height: 20, borderWidth: 1 })
  label(p2, 'Reference', 490)
  const reference = form.createTextField('reference')
  reference.setText('REF-001')
  reference.enableReadOnly()
  reference.addToPage(p2, { ...box, y: 490 })
  reference.setFontSize(12)
  label(p2, 'Note', 450)
  const hostile = form.createTextField('hostile')
  hostile.setText('<img src=x onerror="window.__odvPwned=1">')
  hostile.addToPage(p2, { ...box, width: 300, y: 450 })
  hostile.setFontSize(12)
  label(p2, 'Prefix', 410)
  const code = form.createDropdown('code')
  code.addOptions(['AB', 'A'])
  code.addToPage(p2, { ...box, y: 410 })
  code.setFontSize(12)
  label(p2, 'Size', 370)
  const size = form.createDropdown('size')
  size.addOptions(['S', 'M', 'L'])
  size.addToPage(p2, { ...box, width: 90, y: 370 })
  size.addToPage(p2, { ...box, x: 330, width: 90, y: 370 }) // a second widget of the same field
  size.setFontSize(12)
  return Buffer.from(await doc.save())
}

/**
 * A one-page PDF whose only fields cannot be filled in by the viewer: a push button and a signature field. It must
 * be drawn as an ordinary PDF (no forms mode).
 */
export async function makeNonFillablePdf() {
  const { PDFDocument, PDFHexString, StandardFonts } = await import('pdf-lib')
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const form = doc.getForm()
  const page = doc.addPage([612, 792])
  page.drawText('Push button and signature only', { x: 50, y: 740, size: 18, font })
  const go = form.createButton('go')
  go.addToPage('Go', page, { x: 50, y: 680, width: 80, height: 28 })
  const signature = doc.context.register(
    doc.context.obj({
      Type: 'Annot',
      Subtype: 'Widget',
      FT: 'Sig',
      T: PDFHexString.fromText('signature'),
      Rect: [50, 600, 250, 650],
      F: 4,
      P: page.ref,
    }),
  )
  form.acroForm.addField(signature)
  page.node.addAnnot(signature)
  return Buffer.from(await doc.save())
}

/**
 * A five-page PDF with a nested outline (built with pdf-lib, a dev dependency):
 * explicit destinations with a y position, a named destination, a URL entry,
 * an entry whose named destination does not exist, and a plain "Fit" page.
 */
export async function makeOutlinePdf() {
  const { PDFDocument, PDFName, PDFString, StandardFonts } = await import('pdf-lib')
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const pages = []
  for (let i = 1; i <= 5; i++) {
    const page = doc.addPage([612, 792])
    page.drawText(`Outline fixture page ${i}`, { x: 72, y: 720, size: 24, font })
    pages.push(page)
  }
  const ctx = doc.context
  const dest = (page, kind, ...args) => ctx.obj([page.ref, kind, ...args])

  const nodes = [
    {
      title: 'Chapter 1',
      dest: dest(pages[0], 'XYZ', 0, 700, null),
      children: [
        { title: 'Section 1.1', dest: dest(pages[1], 'XYZ', 72, 400, null) },
        { title: 'Section 1.2 (named)', dest: PDFString.of('sec12') },
      ],
    },
    {
      title: 'Chapter 2',
      dest: dest(pages[3], 'Fit'),
      children: [
        { title: 'Example site', uri: 'https://example.com/' },
        { title: 'Missing target', dest: PDFString.of('nowhere') },
      ],
    },
    { title: 'Appendix', dest: dest(pages[4], 'XYZ', null, null, null) },
  ]

  const build = (list, parent) => {
    const refs = list.map(() => ctx.nextRef())
    list.forEach((n, i) => {
      const entry = { Title: PDFString.of(n.title), Parent: parent }
      if (n.dest) entry.Dest = n.dest
      if (n.uri) entry.A = ctx.obj({ S: 'URI', URI: PDFString.of(n.uri) })
      if (i > 0) entry.Prev = refs[i - 1]
      if (i < list.length - 1) entry.Next = refs[i + 1]
      if (n.children) {
        const kids = build(n.children, refs[i])
        Object.assign(entry, { First: kids.first, Last: kids.last, Count: n.children.length })
      }
      ctx.assign(refs[i], ctx.obj(entry))
    })
    return { first: refs[0], last: refs[refs.length - 1] }
  }
  const root = ctx.nextRef()
  const top = build(nodes, root)
  ctx.assign(root, ctx.obj({ Type: 'Outlines', First: top.first, Last: top.last, Count: nodes.length }))
  doc.catalog.set(PDFName.of('Outlines'), root)
  doc.catalog.set(
    PDFName.of('Names'),
    ctx.obj({ Dests: { Names: [PDFString.of('sec12'), dest(pages[2], 'XYZ', 0, 500, null)] } }),
  )
  return Buffer.from(await doc.save())
}

/**
 * Four portrait Letter pages whose own `/Rotate` is 0, 90, 180 and 270 (built with pdf-lib). Each has a
 * solid black square near the top-left of its content space and the line "Rotated fixture page N",
 * so a test can tell which way a page is meant to be shown.
 */
export async function makeRotatedPagesPdf() {
  const { PDFDocument, StandardFonts, degrees, rgb } = await import('pdf-lib')
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.HelveticaBold)
  ;[0, 90, 180, 270].forEach((angle, i) => {
    const page = doc.addPage([612, 792])
    page.drawRectangle({ x: 36, y: 696, width: 60, height: 60, color: rgb(0, 0, 0) })
    page.drawText(`Rotated fixture page ${i + 1}`, { x: 120, y: 716, size: 28, font, color: rgb(0, 0, 0) })
    page.setRotation(degrees(angle))
  })
  return Buffer.from(await doc.save())
}

/**
 * A Word document with real heading styles (Heading 1-3 by name, a custom
 * style with an outline level) and a page break, so the second section holds
 * headings too. Includes `styles.xml`, as Word writes it.
 */
export async function makeHeadingsDocx() {
  const zip = new JSZip()
  const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`,
  )
  zip.folder('_rels').file(
    '.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`,
  )
  const style = (id, name, extra = '') =>
    `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/>${extra}</w:style>`
  const heading = (n, size) =>
    style(`Heading${n}`, `heading ${n}`, `<w:pPr><w:keepNext/><w:outlineLvl w:val="${n - 1}"/></w:pPr><w:rPr><w:b/><w:sz w:val="${size}"/></w:rPr>`)
  const p = (text, styleId) =>
    `<w:p>${styleId ? `<w:pPr><w:pStyle w:val="${styleId}"/></w:pPr>` : ''}<w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`
  const pageBreak = '<w:p><w:r><w:br w:type="page"/></w:r></w:p>'
  const word = zip.folder('word')
  word.file(
    'styles.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="${W}">
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
  ${heading(1, 36)}${heading(2, 30)}${heading(3, 26)}
  ${style('ChapterTitle', 'Chapter Title', '<w:pPr><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:i/><w:sz w:val="30"/></w:rPr>')}
</w:styles>`,
  )
  word.file(
    'document.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="${W}">
  <w:body>
    ${p('Overview', 'Heading1')}
    ${p('Some opening text.')}
    ${p('Background', 'Heading2')}
    ${p('More text.')}
    ${pageBreak}
    ${p('Method', 'Heading1')}
    ${p('Details', 'Heading2')}
    ${p('Deep dive', 'Heading3')}
    ${p('Custom chapter title', 'ChapterTitle')}
    ${p('Results', 'Heading1')}
    ${p('The end.')}
    <w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr>
  </w:body>
</w:document>`,
  )
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
}

/** A deck with title placeholders on slides 1, 2 and 4; slide 3 is a plain text box (no title). */
export async function makeTitledPptx() {
  const pptx = new PptxGenJS()
  pptx.layout = 'LAYOUT_WIDE'
  pptx.defineSlideMaster({
    title: 'TITLED',
    objects: [{ placeholder: { options: { name: 'title', type: 'title', x: 0.5, y: 0.3, w: 12, h: 0.9, fontSize: 28 }, text: '' } }],
  })
  const titled = (title) => {
    const s = pptx.addSlide({ masterName: 'TITLED' })
    s.addText(title, { placeholder: 'title' })
    s.addText('Body text for ' + title, { x: 0.5, y: 2, w: 12, h: 1, fontSize: 18 })
  }
  titled('Agenda')
  titled('Market & growth')
  const plain = pptx.addSlide()
  plain.addText('A slide without a title placeholder', { x: 0.5, y: 2, w: 12, h: 1, fontSize: 18 })
  titled('Wrap up')
  const raw = await pptx.write({ outputType: 'nodebuffer' })
  return sanitizePptx(raw)
}

/** A one-slide deck with an embedded PNG (exercises the media path). */
export async function makeImagePptx() {
  const pptx = new PptxGenJS()
  pptx.layout = 'LAYOUT_WIDE'
  const s = pptx.addSlide()
  s.addText('Deck with an image', { x: 0.5, y: 0.3, w: 12, h: 0.8, fontSize: 28, bold: true })
  // 2×2 red PNG (every chunk CRC valid: Firefox refuses to decode a PNG with a bad one, Chrome does not).
  const png =
    'image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGP4z8AARAwQCgAf7gP9i18U1AAAAABJRU5ErkJggg=='
  s.addImage({ data: png, x: 1, y: 1.5, w: 4, h: 4 })
  const raw = await pptx.write({ outputType: 'nodebuffer' })
  return sanitizePptx(raw)
}

export const SAMPLE_JSON = JSON.stringify(
  { name: 'omni-doc-viewer', formats: ['pdf', 'docx', 'xlsx', 'pptx', 'json', 'code', 'html', 'video'], clientSide: true, stars: 4 },
  null,
  0,
)

export const SAMPLE_CODE = `import { createViewer } from 'omni-doc-viewer'

// A tiny example rendered with line numbers.
const viewer = createViewer({ host: document.getElementById('host')!, pagination: true })
await viewer.load(file)
viewer.subscribe((state) => console.log(state.page, '/', state.pageCount))
`

export const SAMPLE_HTML = `<!doctype html>
<html><head><meta charset="utf-8"><title>Sample</title>
<style>body{font-family:system-ui;padding:24px;color:#1d1d1f}h1{margin-top:0}</style></head>
<body><h1>HTML, sandboxed</h1><p>This page is sanitized with DOMPurify and shown in an <code>&lt;iframe sandbox&gt;</code>.</p>
<script>alert('this never runs')</script></body></html>
`

export const SAMPLE_TXT = `omni-doc-viewer — plain text sample

Plain text, logs and any UTF-8 file render in a wrapped <pre>.
Long lines soft-wrap so nothing scrolls horizontally, and the text is
selectable, copyable and searchable (Ctrl+F in the viewer).

  1. one
  2. two
  3. three
`

/** 2-second stereo 440 Hz / 660 Hz sine tone as a 16-bit PCM WAV. */
export function makeWav(seconds = 2, sampleRate = 22050) {
  const channels = 2
  const frames = seconds * sampleRate
  const dataBytes = frames * channels * 2
  const buf = Buffer.alloc(44 + dataBytes)
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + dataBytes, 4); buf.write('WAVE', 8)
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(channels, 22)
  buf.writeUInt32LE(sampleRate, 24); buf.writeUInt32LE(sampleRate * channels * 2, 28); buf.writeUInt16LE(channels * 2, 32); buf.writeUInt16LE(16, 34)
  buf.write('data', 36); buf.writeUInt32LE(dataBytes, 40)
  let o = 44
  for (let i = 0; i < frames; i++) {
    const t = i / sampleRate
    const env = Math.min(1, t * 8, (seconds - t) * 8) // fade in/out
    buf.writeInt16LE(Math.round(Math.sin(2 * Math.PI * 440 * t) * env * 12000), o); o += 2
    buf.writeInt16LE(Math.round(Math.sin(2 * Math.PI * 660 * t) * env * 12000), o); o += 2
  }
  return buf
}

/** A 4:3 deck (10in × 7.5in) — decks are not always 16:9. */
export async function makeDeck4x3() {
  const pptx = new PptxGenJS()
  pptx.layout = 'LAYOUT_4x3'
  for (let i = 1; i <= 3; i++) {
    const s = pptx.addSlide()
    s.addText(`Slide ${i} of a 4:3 deck`, { x: 0.5, y: 0.4, w: 9, h: 0.8, fontSize: 28, bold: true })
    s.addText('Text that reaches the right edge of the slide ' + 'x'.repeat(40), { x: 0.5, y: 1.6, w: 9, h: 1, fontSize: 14 })
    s.addShape(pptx.ShapeType.rect, { x: 0.5, y: 3, w: 9, h: 3.8, fill: { color: 'DDE8FF' }, line: { color: '2257D6' } })
  }
  const raw = await pptx.write({ outputType: 'nodebuffer' })
  return sanitizePptx(raw)
}

// ---------------------------------------------------------------------------
// TIFF — a small multi-page file written by hand (classic TIFF, little endian,
// one Deflate-compressed strip per page): an RGB gradient, a checkerboard, and
// a fax-style bilevel page (204 x 98 dpi, so its pixels are not square: the
// ring on it only looks round once the viewer corrects the aspect).
// ---------------------------------------------------------------------------
export async function makeTiff() {
  const { deflateSync } = await import('node:zlib')

  const rgbGradient = (w, h) => {
    const px = Buffer.alloc(w * h * 3)
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) px.set([Math.round((255 * (x >> 4)) / ((w - 1) >> 4)), Math.round((255 * (y >> 4)) / ((h - 1) >> 4)), 160], (y * w + x) * 3) // 16 px bands: tiny once deflated
    return px
  }
  const checkerboard = (w, h) => {
    const px = Buffer.alloc(w * h * 3)
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const dark = ((x >> 4) + (y >> 4)) & 1
        px.set(dark ? [34, 87, 214] : [240, 244, 252], (y * w + x) * 3)
      }
    return px
  }
  // 1 bit per pixel, WhiteIsZero (bit 1 = black): an elliptical ring that is a circle at 204 x 98 dpi.
  const faxRing = (w, h) => {
    const rowBytes = Math.ceil(w / 8)
    const px = Buffer.alloc(rowBytes * h)
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const dx = (x - w / 2) / (w * 0.45)
        const dy = (y - h / 2) / (h * 0.45)
        const r = Math.hypot(dx, dy)
        if ((r > 0.82 && r < 1) || (Math.abs(x - w / 2) < 3 && r < 1)) px[y * rowBytes + (x >> 3)] |= 0x80 >> (x & 7)
      }
    return px
  }

  const pages = [
    { w: 640, h: 440, spp: 3, bps: 8, photo: 2, data: rgbGradient(640, 440) },
    { w: 640, h: 440, spp: 3, bps: 8, photo: 2, data: checkerboard(640, 440) },
    { w: 816, h: 392, spp: 1, bps: 1, photo: 0, data: faxRing(816, 392), res: [204, 98] },
  ]

  const parts = [Buffer.alloc(8)]
  parts[0].write('II', 0, 'latin1')
  parts[0].writeUInt16LE(42, 2)
  let pos = 8
  const push = (buf) => {
    const at = pos
    parts.push(buf)
    pos += buf.length
    if (pos & 1) {
      parts.push(Buffer.alloc(1))
      pos += 1
    }
    return at
  }
  const ifdOffsets = []
  const nextPointerAt = []
  for (const p of pages) {
    const strip = deflateSync(p.data)
    const stripAt = push(strip)
    const entries = [
      [256, 4, [p.w]], [257, 4, [p.h]], [258, 3, new Array(p.spp).fill(p.bps)], [259, 3, [8]], [262, 3, [p.photo]],
      [273, 4, [stripAt]], [277, 3, [p.spp]], [278, 4, [p.h]], [279, 4, [strip.length]],
    ]
    if (p.res) entries.push([282, 5, [p.res[0], 1]], [283, 5, [p.res[1], 1]], [296, 3, [2]])
    entries.sort((a, b) => a[0] - b[0])
    const sizeOf = { 3: 2, 4: 4, 5: 4 }
    const count = (e) => (e[1] === 5 ? e[2].length / 2 : e[2].length)
    const bytesOf = (e) => (e[1] === 5 ? 8 * count(e) : sizeOf[e[1]] * count(e))
    const extraLen = entries.reduce((n, e) => n + (bytesOf(e) > 4 ? bytesOf(e) + (bytesOf(e) & 1) : 0), 0)
    const ifdAt = pos
    const buf = Buffer.alloc(2 + entries.length * 12 + 4 + extraLen)
    buf.writeUInt16LE(entries.length, 0)
    let extraAt = 2 + entries.length * 12 + 4
    entries.forEach((e, i) => {
      const o = 2 + i * 12
      buf.writeUInt16LE(e[0], o)
      buf.writeUInt16LE(e[1], o + 2)
      buf.writeUInt32LE(count(e), o + 4)
      const write = (at) => {
        let q = at
        for (const v of e[2]) {
          if (e[1] === 3) { buf.writeUInt16LE(v, q); q += 2 } else { buf.writeUInt32LE(v, q); q += 4 }
        }
      }
      if (bytesOf(e) <= 4) write(o + 8)
      else {
        buf.writeUInt32LE(ifdAt + extraAt, o + 8)
        write(extraAt)
        extraAt += bytesOf(e) + (bytesOf(e) & 1)
      }
    })
    ifdOffsets.push(ifdAt)
    nextPointerAt.push(ifdAt + 2 + entries.length * 12)
    push(buf)
  }
  const out = Buffer.concat(parts)
  out.writeUInt32LE(ifdOffsets[0], 4)
  nextPointerAt.forEach((at, i) => out.writeUInt32LE(ifdOffsets[i + 1] ?? 0, at))
  return out
}

// ---------------------------------------------------------------------------
// Big TIFF — for the TIFF worker tests: the first page is 6000 x 6000 pixels (36 megapixels, about 108 MB of
// raw RGB that take a second or more to inflate and convert), a smooth gradient so the file stays small (a few MB),
// written as Deflate strips of 128 rows (the way scanners and image tools write big pages). The second page is a small
// checkerboard, so the file is also a multi-page one. Classic TIFF, little endian.
// ---------------------------------------------------------------------------
export async function makeBigTiff({ width = 6000, height = 6000 } = {}) {
  const { deflateSync } = await import('node:zlib')
  const ROWS = 128
  const gradient = (w, y0, n) => {
    const px = Buffer.alloc(w * n * 3)
    for (let y = 0; y < n; y++)
      for (let x = 0; x < w; x++) px.set([(x >> 4) * 3 & 255, ((y0 + y) >> 4) * 3 & 255, 160], (y * w + x) * 3) // 16 px bands: tiny once deflated
    return px
  }
  const checkerboard = (w, y0, n) => {
    const px = Buffer.alloc(w * n * 3)
    for (let y = 0; y < n; y++)
      for (let x = 0; x < w; x++) px.set(((x >> 5) + ((y0 + y) >> 5)) & 1 ? [34, 87, 214] : [240, 244, 252], (y * w + x) * 3)
    return px
  }
  const pages = [
    { w: width, h: height, paint: gradient },
    { w: 1200, h: 800, paint: checkerboard },
  ]

  const parts = [Buffer.alloc(8)]
  parts[0].write('II', 0, 'latin1')
  parts[0].writeUInt16LE(42, 2)
  let pos = 8
  const push = (buf) => {
    const at = pos
    parts.push(buf)
    pos += buf.length
    if (pos & 1) {
      parts.push(Buffer.alloc(1))
      pos += 1
    }
    return at
  }
  const ifdOffsets = []
  const nextPointerAt = []
  for (const p of pages) {
    const stripAt = []
    const stripLen = []
    for (let y0 = 0; y0 < p.h; y0 += ROWS) {
      const strip = deflateSync(p.paint(p.w, y0, Math.min(ROWS, p.h - y0)), { level: 1 })
      stripAt.push(push(strip))
      stripLen.push(strip.length)
    }
    // Entries: [tag, type (3 = SHORT, 4 = LONG), values]. Arrays of more than one value live outside the entry.
    const entries = [
      [256, 4, [p.w]], [257, 4, [p.h]], [258, 3, [8, 8, 8]], [259, 3, [8]], [262, 3, [2]],
      [273, 4, stripAt], [277, 3, [3]], [278, 4, [ROWS]], [279, 4, stripLen],
    ]
    const size = (e) => (e[1] === 3 ? 2 : 4) * e[2].length
    const outLine = entries.reduce((n, e) => n + (size(e) > 4 ? size(e) + (size(e) & 1) : 0), 0)
    const ifdAt = pos
    const buf = Buffer.alloc(2 + entries.length * 12 + 4 + outLine)
    buf.writeUInt16LE(entries.length, 0)
    let extraAt = 2 + entries.length * 12 + 4
    entries.forEach((e, i) => {
      const o = 2 + i * 12
      buf.writeUInt16LE(e[0], o)
      buf.writeUInt16LE(e[1], o + 2)
      buf.writeUInt32LE(e[2].length, o + 4)
      const write = (at) => e[2].forEach((v, k) => (e[1] === 3 ? buf.writeUInt16LE(v, at + 2 * k) : buf.writeUInt32LE(v, at + 4 * k)))
      if (size(e) <= 4) write(o + 8)
      else {
        buf.writeUInt32LE(ifdAt + extraAt, o + 8)
        write(extraAt)
        extraAt += size(e) + (size(e) & 1)
      }
    })
    ifdOffsets.push(ifdAt)
    nextPointerAt.push(ifdAt + 2 + entries.length * 12)
    push(buf)
  }
  const out = Buffer.concat(parts)
  out.writeUInt32LE(ifdOffsets[0], 4)
  nextPointerAt.forEach((at, i) => out.writeUInt32LE(ifdOffsets[i + 1] ?? 0, at))
  return out
}

// ---------------------------------------------------------------------------
// EPUB — three chapters, an SVG illustration, internal links and one remote
// image that the viewer must refuse to fetch.
// ---------------------------------------------------------------------------
export async function makeEpub() {
  const zip = new JSZip()
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' })
  zip.file(
    'META-INF/container.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`,
  )
  const chapter = (title, body) => `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml"><head><title>${title}</title><style>body{color:#f0f}</style></head><body>${body}</body></html>`
  zip.file(
    'OEBPS/content.opf',
    `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>omni-doc-viewer sample</dc:title><dc:identifier id="id">urn:uuid:omni-doc-viewer-sample</dc:identifier><dc:language>en</dc:language></metadata>
  <manifest>
    <item id="c1" href="chapter1.xhtml" media-type="application/xhtml+xml"/>
    <item id="c2" href="chapter2.xhtml" media-type="application/xhtml+xml"/>
    <item id="c3" href="chapter3.xhtml" media-type="application/xhtml+xml"/>
    <item id="art" href="images/art.svg" media-type="image/svg+xml"/>
  </manifest>
  <spine><itemref idref="c1"/><itemref idref="c2"/><itemref idref="c3"/></spine>
</package>`,
  )
  zip.file(
    'OEBPS/chapter1.xhtml',
    chapter(
      'Chapter 1',
      `<h1 id="start">A sample book</h1>
<p>This EPUB is read entirely in your browser. Each chapter is a page; the book's own styling is ignored so every book looks the same and stays readable.</p>
<p><img src="images/art.svg" alt="A simple illustration"/></p>
<p>Jump to <a href="chapter2.xhtml">chapter two</a>, or to <a href="chapter3.xhtml#end">the end of chapter three</a>.</p>
<p>The picture below lives on a remote server, so it is never requested: <img src="https://example.invalid/tracker.png" alt="remote"/></p>`,
    ),
  )
  zip.file(
    'OEBPS/chapter2.xhtml',
    chapter(
      'Chapter 2',
      `<h1>Chapter two</h1>
<p>Chapters are sanitized: <script>document.title = 'hacked'</script>scripts, forms and frames are removed, links open safely in a new tab (<a href="https://example.com/">example.com</a>) and everything else stays text.</p>
<blockquote>Search works across all chapters.</blockquote>
<p><a href="chapter1.xhtml#start">Back to the start</a></p>`,
    ),
  )
  zip.file(
    'OEBPS/chapter3.xhtml',
    chapter(
      'Chapter 3',
      `<h1>Chapter three</h1>
<table><tr><th>Format</th><th>Engine</th></tr><tr><td>TIFF</td><td>utif2</td></tr><tr><td>EPUB</td><td>JSZip</td></tr><tr><td>RTF</td><td>built in</td></tr></table>
<p id="end">The end.</p>`,
    ),
  )
  zip.file(
    'OEBPS/images/art.svg',
    `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="120" viewBox="0 0 320 120"><rect width="320" height="120" rx="12" fill="#eaf0ff"/><circle cx="70" cy="60" r="38" fill="#2257d6"/><rect x="130" y="30" width="150" height="60" rx="8" fill="#f59e0b"/></svg>`,
  )
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
}

// ---------------------------------------------------------------------------
// RTF — plain text with the usual formatting, a list, a table and a link.
// ---------------------------------------------------------------------------
export const SAMPLE_RTF = [
  '{\\rtf1\\ansi\\deff0',
  '{\\fonttbl{\\f0\\fswiss Arial;}{\\f1\\fmodern Courier New;}}',
  '{\\colortbl;\\red34\\green87\\blue214;\\red190\\green30\\blue45;}',
  '\\pard\\sa200\\qc{\\f0\\fs44\\b omni-doc-viewer}\\par',
  '\\pard\\sa200 A sample {\\b Rich Text Format} document: {\\i italic}, {\\ul underlined}, {\\cf1 blue}, {\\cf2 red}, and {\\f1 monospaced} text, all drawn from the file as plain DOM.\\par',
  '\\pard\\li360\\fi-360\\sa60{\\pntext\\f0\\u8226?\\tab}Bulleted item one\\par',
  '\\pard\\li360\\fi-360\\sa60{\\pntext\\f0\\u8226?\\tab}Bulleted item two\\par',
  '\\pard\\sa200\\sb200 A table:\\par',
  '\\trowd\\trgaph108\\cellx2400\\cellx5200\\pard\\intbl{\\b Format}\\cell{\\b Engine}\\cell\\row',
  '\\trowd\\trgaph108\\cellx2400\\cellx5200\\pard\\intbl RTF\\cell built in\\cell\\row',
  '\\trowd\\trgaph108\\cellx2400\\cellx5200\\pard\\intbl EPUB\\cell JSZip\\cell\\row',
  '\\pard\\sb200 A link: {\\field{\\*\\fldinst HYPERLINK "https://github.com/"}{\\fldrslt {\\ul\\cf1 github.com}}}\\par',
  '}',
].join('\r\n')

// ---------------------------------------------------------------------------
// Large documents for performance tests/benchmarks (see test/browser/office.perf.test.ts).
// ---------------------------------------------------------------------------

/** CRC-32 of a buffer (PNG chunks). */
const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()
function crc32(buf) {
  let c = 0xffffffff
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

/**
 * A decodable RGB PNG (a colour gradient with deterministic noise, so it does
 * not compress to nothing) - stands in for a photo. `seed` makes each one differ.
 */
export function makeNoisePng(width = 320, height = 214, seed = 1) {
  const row = width * 3 + 1
  const raw = Buffer.alloc(row * height)
  let x = (seed * 2654435761) >>> 0 || 1
  for (let y = 0; y < height; y++) {
    raw[y * row] = 0
    for (let i = 0; i < width; i++) {
      x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0
      const o = y * row + 1 + i * 3
      raw[o] = ((i * 255) / width + (seed * 37) + (x & 3)) & 255
      raw[o + 1] = ((y * 255) / height + (x >>> 8 & 3)) & 255
      raw[o + 2] = (128 + seed * 11 + (x >>> 16 & 3)) & 255
    }
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4)
    len.writeUInt32BE(data.length)
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(crc32(body))
    return Buffer.concat([len, body, crc])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 2 // RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 3 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

/**
 * A `pages`-page Word document: every page has a Heading 1 ("Page N"), a dozen
 * paragraphs and (with `images`) a picture, separated by hard page breaks.
 * Pictures cycle through `distinctImages` different PNGs.
 */
export async function makeLargeDocx({ pages = 300, images = true, distinctImages = 30 } = {}) {
  const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
  const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
  const zip = new JSZip()
  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="png" ContentType="image/png"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`,
  )
  zip.folder('_rels').file(
    '.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`,
  )
  const word = zip.folder('word')
  word.file(
    'styles.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="${W}">
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
  <w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:pPr><w:keepNext/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:sz w:val="36"/></w:rPr></w:style>
</w:styles>`,
  )
  const count = images ? Math.min(distinctImages, pages) : 0
  let rels = ''
  for (let i = 0; i < count; i++) {
    word.file(`media/image${i + 1}.png`, makeNoisePng(320, 214, i + 1))
    rels += `<Relationship Id="rIdImg${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image${i + 1}.png"/>`
  }
  word.folder('_rels').file(
    'document.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels}</Relationships>`,
  )
  const EMU = 9525 // per px
  const picture = (n) =>
    `<w:p><w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" distT="0" distB="0" distL="0" distR="0">` +
    `<wp:extent cx="${384 * EMU}" cy="${256 * EMU}"/><wp:docPr id="${n}" name="Picture ${n}"/>` +
    `<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
    `<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${n}" name="image${n}.png"/><pic:cNvPicPr/></pic:nvPicPr>` +
    `<pic:blipFill><a:blip xmlns:r="${R}" r:embed="rIdImg${((n - 1) % count) + 1}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
    `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${384 * EMU}" cy="${256 * EMU}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>` +
    `</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`
  const run = (text, props = '') => `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ''}<w:t xml:space="preserve">${text}</w:t></w:r>`
  let body = ''
  for (let n = 1; n <= pages; n++) {
    body += `<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr>${run(`Page ${n}`)}</w:p>`
    for (let k = 1; k <= 4; k++) {
      // Several runs per paragraph (plain / bold / italic), ~3 lines each.
      body +=
        '<w:p>' +
        run(`Lorem ipsum dolor sit amet, consectetur adipiscing elit ${n}.${k}${k === 3 ? ` marker${n}` : ''}, `) +
        run('sed do eiusmod tempor ', '<w:b/>') +
        run('incididunt ut labore et dolore magna aliqua; ') +
        run('ut enim ad minim veniam, ', '<w:i/>') +
        run('quis nostrud exercitation ullamco laboris.') +
        '</w:p>'
    }
    if (count) body += picture(n)
    if (n < pages) body += '<w:p><w:r><w:br w:type="page"/></w:r></w:p>'
  }
  word.file(
    'document.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="${W}"><w:body>${body}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr></w:body></w:document>`,
  )
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
}

/**
 * A `slides`-slide deck: a title and bullets on every slide, a picture on
 * each, and a native bar chart on every `chartEvery`-th slide.
 */
export async function makeLargePptx({ slides = 200, chartEvery = 4, distinctImages = 30 } = {}) {
  const pptx = new PptxGenJS()
  pptx.layout = 'LAYOUT_WIDE'
  const images = []
  for (let i = 0; i < Math.min(distinctImages, slides); i++) {
    images.push('image/png;base64,' + makeNoisePng(320, 214, i + 1).toString('base64'))
  }
  for (let n = 1; n <= slides; n++) {
    const s = pptx.addSlide()
    s.addText(`Slide ${n}`, { x: 0.5, y: 0.3, w: 12, h: 0.8, fontSize: 28, bold: true })
    s.addText(
      [
        { text: `Point one of slide ${n}`, options: { bullet: true, fontSize: 18 } },
        { text: `Marker marker${n}`, options: { bullet: true, fontSize: 18 } },
      ],
      { x: 0.5, y: 1.3, w: 6, h: 2 },
    )
    s.addImage({ data: images[(n - 1) % images.length], x: 7, y: 1.3, w: 5.5, h: 3.67 })
    // A row of small labelled boxes, as on a busy real-world slide.
    for (let k = 0; k < 10; k++) {
      s.addText(`Box ${k + 1}`, {
        x: 0.5 + (k % 5) * 2.4, y: 5.4 + Math.floor(k / 5) * 0.9, w: 2.2, h: 0.7, fontSize: 12,
        shape: pptx.ShapeType.roundRect, fill: { color: k % 2 ? 'DBEAFE' : 'E0E7FF' }, line: { color: '3B82F6', width: 1 },
      })
    }
    if (chartEvery && n % chartEvery === 0) {
      s.addChart(
        pptx.ChartType.bar,
        [{ name: 'Series', labels: ['Q1', 'Q2', 'Q3', 'Q4'], values: [n, n + 10, n + 20, n + 5] }],
        { x: 0.5, y: 4.2, w: 6, h: 3, barDir: 'col' },
      )
    }
  }
  const raw = await pptx.write({ outputType: 'nodebuffer' })
  return sanitizePptx(raw)
}

/**
 * A big PDF for range-loading tests (built with pdf-lib): `pages` pages, each with a line of text and one
 * uncompressed noise image, so the file is ~`pages * width * height * 3` bytes (about 94 MB by default) and
 * cannot shrink. Not linearized: the index is at the end, as in most real files.
 */
export async function makeBigPdf({ pages = 40, width = 1024, height = 768 } = {}) {
  const { PDFDocument, StandardFonts, pushGraphicsState, popGraphicsState, concatTransformationMatrix, drawObject } =
    await import('pdf-lib')
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const ctx = doc.context
  const pixels = new Uint8Array(width * height * 3)
  const words = new Uint32Array(pixels.buffer, 0, Math.floor(pixels.length / 4))
  let x = 2463534242
  for (let i = 1; i <= pages; i++) {
    // xorshift32: cheap noise that no compressor can shrink, different on every page.
    for (let j = 0; j < words.length; j++) {
      x ^= x << 13
      x ^= x >>> 17
      x ^= x << 5
      words[j] = x >>> 0
    }
    const image = ctx.register(
      ctx.stream(pixels.slice(), {
        Type: 'XObject',
        Subtype: 'Image',
        Width: width,
        Height: height,
        ColorSpace: 'DeviceRGB',
        BitsPerComponent: 8,
      }),
    )
    const page = doc.addPage([612, 792])
    const key = page.node.newXObject('Noise', image)
    page.drawText(`Range page ${i} of ${pages}`, { x: 72, y: 740, size: 24, font })
    page.pushOperators(pushGraphicsState(), concatTransformationMatrix(468, 0, 0, 351, 72, 300), drawObject(key), popGraphicsState())
  }
  return doc.save()
}
