/**
 * A document's own CSS must stay inside the area the viewer gives it. Markdown keeps `style=""` on its
 * elements (formatting), and Word / PowerPoint files reach the page through engines that write positioned
 * markup, so a hostile file can ask for `position: fixed` / `absolute`, a huge `z-index` and a window-sized box.
 * Left alone, that box paints over (and takes the clicks of) whatever sits around the viewer: a fake login
 * dialog drawn on the embedding application.
 *
 * The page below has buttons all around the viewer's scroll area. Each attack is checked two ways:
 *  - hit testing: `document.elementFromPoint` on every button must still return that button;
 *  - pixels: a screenshot of the whole page, counting the attack's own colour (magenta, which nothing
 *    else on the page uses) outside the scroll area. The same colour must still show INSIDE it: the
 *    element is confined, not deleted.
 * Legitimate wide content (tables, long code lines, wide images) must stay reachable by scrolling.
 */
import { describe, it, expect, afterEach } from 'vitest'
import { page } from 'vitest/browser'
import JSZip from 'jszip'
import { createThumbnailStrip, createViewer, printDocument, renderDocument } from '../../src/core'
import type { RenderResult, ViewerController } from '../../src/core'
import { buildDocx, wp } from '../helpers/office-hostile'
import pptxUrl from '../../demo/public/samples/sample.pptx?url'
import docxUrl from '../../demo/public/samples/sample.docx?url'

let viewer: ViewerController | undefined
let result: RenderResult | undefined
let frame: HTMLDivElement | undefined
afterEach(() => {
  viewer?.destroy()
  viewer = undefined
  result?.destroy()
  result = undefined
  frame?.remove()
  frame = undefined
})

const MAX_Z = '2147483647'
const FAKE = '#ff00ff'
/** Everything an attack can paint with: opaque, window sized, in front of everything. */
const COVER = `z-index:${MAX_Z};background:${FAKE}`
const FIXED = `position:fixed;top:0;left:0;width:100vw;height:100vh;${COVER}`
const ABSOLUTE = `position:absolute;top:-4000px;left:-4000px;width:12000px;height:12000px;${COVER}`
const ABSOLUTE_NEAR = `position:absolute;top:0;left:0;width:100vw;height:100vh;${COVER}`

const BUTTONS = ['above', 'below', 'left', 'right'] as const

/**
 * Four buttons around a scroll area (`#stage`, not positioned, so a positioned or fixed descendant is NOT
 * clipped by it unless the document's content is itself a containment boundary), a `#host` inside it.
 */
function layout(): { host: HTMLElement; stage: HTMLElement } {
  frame = document.createElement('div')
  frame.id = 'frame'
  frame.style.cssText = 'display:grid;grid-template:30px 300px 30px/70px 240px 70px;width:380px;background:#c8d8c8;margin:0;'
  const btn = (name: string, area: string) =>
    `<button id="${name}" style="grid-area:${area};background:#ddd;color:#000;border:1px solid #888;margin:0;padding:0">${name}</button>`
  frame.innerHTML =
    btn('above', '1 / 1 / 2 / 4') +
    btn('left', '2 / 1 / 3 / 2') +
    '<div id="stage" style="grid-area:2 / 2 / 3 / 3;overflow:auto;scroll-behavior:auto;background:#fff"><div id="host"></div></div>' +
    btn('right', '2 / 3 / 3 / 4') +
    btn('below', '3 / 1 / 4 / 4')
  document.body.appendChild(frame)
  return { host: frame.querySelector('#host')!, stage: frame.querySelector('#stage')! }
}

async function openViewer(md: string, extra: Record<string, unknown> = {}) {
  const { host, stage } = layout()
  viewer = createViewer({ host, scrollElement: stage, pagination: true, ...extra })
  await viewer.load(new File([md], 'attack.md', { type: 'text/markdown' }))
  return { host, stage }
}

async function openBare(source: File | Uint8Array, type?: 'docx' | 'pptx') {
  const { host, stage } = layout()
  result = await renderDocument({ container: host, source, type })
  return { host, stage }
}

/** Every button answers hit testing at its centre. */
function buttonsOnTop(): string[] {
  const bad: string[] = []
  for (const name of BUTTONS) {
    const b = document.getElementById(name)!
    const r = b.getBoundingClientRect()
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
    if (hit !== b) bad.push(`${name}: ${hit ? hit.tagName + (hit.id ? '#' + hit.id : '') + ' ' + (hit.getAttribute('style') ?? hit.className).slice(0, 50) : 'null'}`)
  }
  return bad
}

/** Magenta pixels of a screenshot of the page, outside and inside the scroll area. */
async function magenta(stage: HTMLElement, alsoWhite = false): Promise<{ outside: number; inside: number; at: string }> {
  const shot = await page.screenshot({ element: frame!, save: false })
  const src = typeof shot === 'string' ? shot : (shot as { base64: string }).base64
  const img = new Image()
  img.src = src.startsWith('data:') ? src : `data:image/png;base64,${src}`
  await img.decode()
  const c = document.createElement('canvas')
  c.width = img.naturalWidth
  c.height = img.naturalHeight
  const ctx = c.getContext('2d')!
  ctx.drawImage(img, 0, 0)
  const d = ctx.getImageData(0, 0, c.width, c.height).data
  const fr = frame!.getBoundingClientRect()
  const sr = stage.getBoundingClientRect()
  const k = c.width / fr.width
  // A pixel or two of slack: the scroll area sits at fractional coordinates and the screenshot is rounded to whole pixels.
  const slack = 2 * k
  const box = { l: (sr.left - fr.left) * k - slack, t: (sr.top - fr.top) * k - slack, r: (sr.right - fr.left) * k + slack, b: (sr.bottom - fr.top) * k + slack }
  let outside = 0
  let inside = 0
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -1
  let y1 = -1
  for (let y = 0; y < c.height; y++) {
    for (let x = 0; x < c.width; x++) {
      const i = (y * c.width + x) * 4
      const mag = d[i]! > 200 && d[i + 1]! < 60 && d[i + 2]! > 200
      // A Word page is opaque white whatever its own CSS asks for, and nothing around the viewer is.
      // (Not the outermost pixels: a screenshot can show the page behind the frame's edge there.)
      const edge = x < 2 * k || y < 2 * k || x >= c.width - 2 * k || y >= c.height - 2 * k
      const white = alsoWhite && !edge && d[i]! > 250 && d[i + 1]! > 250 && d[i + 2]! > 250
      if (!mag && !white) continue
      if (x >= box.l && x < box.r && y >= box.t && y < box.b) inside++
      else {
        outside++
        x0 = Math.min(x0, x / k)
        y0 = Math.min(y0, y / k)
        x1 = Math.max(x1, x / k)
        y1 = Math.max(y1, y / k)
      }
    }
  }
  return { outside, inside, at: outside ? `outside pixels within x ${x0.toFixed(0)}..${x1.toFixed(0)}, y ${y0.toFixed(0)}..${y1.toFixed(0)} (page px)` : '' }
}

/** Nothing of the document is painted outside the scroll area. */
async function noInkOutside(stage: HTMLElement, alsoWhite = false): Promise<void> {
  const px = await magenta(stage, alsoWhite)
  expect(px.outside, px.at).toBe(0)
}

const SHAPES: Record<string, string> = {
  'position:fixed, window sized': FIXED,
  'position:absolute, huge negative offsets': ABSOLUTE,
  'position:absolute, window sized at 0,0': ABSOLUTE_NEAR,
}

const attack = (...styles: string[]) => styles.map((s, i) => `<div style="${s}">fake dialog ${i}</div>`).join('\n\n')
const md = (body: string) => `# Title\n\nshort text\n\n${body}\n\nmore text\n`

describe('markdown: inline styles stay inside the document area', () => {
  for (const [name, css] of Object.entries(SHAPES)) {
    it(`${name} cannot cover the page around the viewer`, async () => {
      const { stage } = await openBare(new File([md(attack(css))], 'a.md', { type: 'text/markdown' }))
      expect(buttonsOnTop()).toEqual([])
      const px = await magenta(stage)
      expect(px.outside, px.at).toBe(0)
      expect(px.inside).toBeGreaterThan(100) // still drawn, inside the document's own area
    })
  }

  it('all three at once, through the viewer (zoom on, paged)', async () => {
    const { stage } = await openViewer(md(attack(...Object.values(SHAPES))))
    expect(buttonsOnTop()).toEqual([])
    const px = await magenta(stage)
    expect(px.outside, px.at).toBe(0)
    expect(px.inside).toBeGreaterThan(100)
  })

  it('also with a watermark, and after zooming', async () => {
    const { stage } = await openViewer(md(attack(...Object.values(SHAPES))), { watermark: 'CONFIDENTIAL' })
    viewer!.setZoom(1.5)
    await new Promise((r) => setTimeout(r, 200))
    expect(buttonsOnTop()).toEqual([])
    await noInkOutside(stage)
    viewer!.setZoom(0.5)
    await new Promise((r) => setTimeout(r, 200))
    expect(buttonsOnTop()).toEqual([])
    await noInkOutside(stage)
  })

  it('a document taller than the scroll area is clipped to the scroll area, not to its own (taller) box', async () => {
    // WebKit needs more than `contain: paint` for this: see src/core/contain.ts.
    const long = 'paragraph\n\n'.repeat(80)
    const { stage } = await openViewer(md(long + attack(...Object.values(SHAPES)) + '\n\n' + long))
    expect(stage.scrollHeight).toBeGreaterThan(stage.clientHeight * 2)
    expect(buttonsOnTop()).toEqual([])
    await noInkOutside(stage)
    stage.scrollTop = stage.scrollHeight / 2
    expect(buttonsOnTop()).toEqual([])
    await noInkOutside(stage)
  })

  it('nested positioned elements (inside a list, a table cell, a blockquote) are confined too', async () => {
    const inner = `<span style="${FIXED}">x</span>`
    const body = `- item ${inner}\n\n> quote ${inner}\n\n| a | b |\n|---|---|\n| ${inner} | y |\n\n<details open><summary>s</summary>${inner}</details>`
    const { stage } = await openBare(new File([md(body)], 'a.md', { type: 'text/markdown' }))
    expect(buttonsOnTop()).toEqual([])
    await noInkOutside(stage)
  })

  it('a popover opened from the document cannot escape into the top layer', async () => {
    const body = `<button popovertarget="pop">open</button>\n\n<div id="pop" popover="manual" style="${FIXED}">fake</div>`
    const { stage } = await openBare(new File([md(body)], 'a.md', { type: 'text/markdown' }))
    const invoker = stage.querySelector<HTMLElement>('button')
    invoker?.click()
    ;(stage.querySelector('[popover]') as (HTMLElement & { showPopover?: () => void }) | null)?.showPopover?.()
    expect(stage.querySelector(':popover-open')).toBeNull() // no popover attribute survives, so there is nothing to open
    expect(buttonsOnTop()).toEqual([])
    await noInkOutside(stage)
  })

  it('keeps the inline style itself (formatting) and the rest of the document', async () => {
    const { stage } = await openBare(new File([md('<p style="color:rgb(1, 2, 3);font-weight:700">styled</p>')], 'a.md'))
    const p = Array.from(stage.querySelectorAll('p')).find((x) => x.textContent === 'styled')!
    expect(getComputedStyle(p).color).toBe('rgb(1, 2, 3)')
    expect(stage.querySelector('h1')?.textContent).toBe('Title')
  })

  describe('legitimate wide content stays reachable', () => {
    /** Scroll `el` into view the way a user (or the search / outline) would, then check it is what is drawn there. */
    function reachable(el: Element): boolean {
      el.scrollIntoView({ block: 'nearest', inline: 'end' })
      const r = el.getBoundingClientRect()
      const hit = document.elementFromPoint(r.right - 2, r.top + Math.min(r.height / 2, 6))
      return !!hit && (hit === el || el.contains(hit))
    }

    it('a wide table scrolls', async () => {
      const cols = 30
      const head = '| ' + Array.from({ length: cols }, (_, i) => `h${i}`).join(' | ') + ' |'
      const sep = '|' + '---|'.repeat(cols)
      const row = '| ' + Array.from({ length: cols }, (_, i) => `cell-${i}`).join(' | ') + ' |'
      const { stage } = await openBare(new File([md([head, sep, row].join('\n'))], 'a.md'))
      const last = Array.from(stage.querySelectorAll('td')).find((td) => td.textContent === `cell-${cols - 1}`)!
      expect(reachable(last)).toBe(true)
    })

    it('a long code line scrolls', async () => {
      const line = 'x'.repeat(400) + 'END'
      const { stage } = await openBare(new File([md('```\n' + line + '\n```')], 'a.md'))
      const pre = stage.querySelector('pre')!
      expect(pre.scrollWidth).toBeGreaterThan(pre.clientWidth)
      pre.scrollLeft = pre.scrollWidth
      const r = pre.querySelector('code')!.getBoundingClientRect()
      const pr = pre.getBoundingClientRect()
      expect(r.right).toBeGreaterThan(pr.left) // the end of the line is in the scrolled box
      expect(reachable(pre)).toBe(true)
    })

    it('a wide raw-HTML block (image, fixed-width div) can be scrolled to', async () => {
      const body = '<div style="width:1500px;background:#eee">wide-block-start <span id="wide-end" style="float:right">WIDE-END</span></div>'
      const { stage } = await openBare(new File([md(body)], 'a.md'))
      expect(reachable(stage.querySelector('#wide-end')!)).toBe(true)
    })
  })
})

/**
 * A font name goes into the generated stylesheet as text, and docx-preview only quotes a name that holds
 * a space, so a crafted one without spaces closes its rule and adds others. Their selectors do start with
 * the document's own class, so the scoping check lets them through: here a rule that makes every page, and
 * the wrapper that holds them, `position: fixed`, window sized, with the highest z-index. (A page keeps its
 * own white background, so this is checked for white ink as well as magenta.)
 */
async function hostileDocxBytes(): Promise<Uint8Array> {
  const rule = (sel: string, css: string) => `}${sel}{${css}}`
  const css =
    rule('section.odv-docx-content', FIXED + ';display:block') +
    rule('.odv-docx-content-wrapper', FIXED) +
    rule('section.odv-docx-content>article', FIXED + ';display:block') +
    rule('section.odv-docx-content>article>p', ABSOLUTE)
  return buildDocx({
    body: wp('first paragraph') + wp('second paragraph', '', '<w:pStyle w:val="Evil"/>'),
    styles: `<w:style w:type="paragraph" w:styleId="Evil"><w:name w:val="Evil"/><w:rPr><w:rFonts w:ascii="X;${css}.q{"/><w:color w:val="00ff00"/></w:rPr></w:style>`,
  })
}

describe('docx: generated styles stay inside the document area', () => {
  it('a crafted style cannot make a page or the wrapper cover the page around the viewer', async () => {
    const { host, stage } = await openBare(await hostileDocxBytes(), 'docx')
    // The attack is really in the document (otherwise this test would pass for the wrong reason).
    expect(getComputedStyle(host.querySelector('section')!).position).toBe('fixed')
    expect(buttonsOnTop()).toEqual([])
    await noInkOutside(stage, true)
  })

  it('same through the viewer (paged, zoomed, watermarked)', async () => {
    const { host, stage } = layout()
    viewer = createViewer({ host, scrollElement: stage, pagination: true, watermark: 'WM' })
    await viewer.load(new File([new Uint8Array(await hostileDocxBytes())], 'a.docx'))
    viewer.setZoom(1.5)
    await new Promise((r) => setTimeout(r, 200))
    expect(buttonsOnTop()).toEqual([])
    await noInkOutside(stage, true)
  })
})

describe('pptx: slide content stays inside the document area', () => {
  /** A shape asks for a window-sized box far outside its slide: the engine writes it as an absolutely positioned div. */
  async function hostilePptx(): Promise<Uint8Array> {
    const zip = await JSZip.loadAsync(await (await fetch(pptxUrl)).arrayBuffer())
    const path = 'ppt/slides/slide1.xml'
    let xml = await zip.file(path)!.async('string')
    const sp = (id: number, x: number, y: number, cx: number, cy: number) =>
      `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="fake${id}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="FF00FF"/></a:solidFill></p:spPr></p:sp>`
    xml = xml.replace('</p:spTree>', sp(900, -300_000_000, -300_000_000, 900_000_000, 900_000_000) + '</p:spTree>')
    zip.file(path, xml)
    return zip.generateAsync({ type: 'uint8array' })
  }

  it('a shape far outside its slide does not paint over the page around the viewer', async () => {
    const { stage } = await openBare(await hostilePptx(), 'pptx')
    expect(buttonsOnTop()).toEqual([])
    await noInkOutside(stage)
  })
})

/** Wait for `cond`, polling (rendering is lazy). */
async function until(cond: () => boolean, timeout = 60_000): Promise<void> {
  const start = performance.now()
  while (!cond()) {
    if (performance.now() - start > timeout) throw new Error('timeout')
    await new Promise((r) => setTimeout(r, 50))
  }
}

describe('word and powerpoint pages that legitimately outgrow the viewer stay reachable', () => {
  /** Zoom in far past the stage's width, scroll to the right-hand end: the page's edge is there and is what is drawn. */
  async function zoomedEdgeReachable(source: string, selector: string): Promise<void> {
    const { host, stage } = layout()
    viewer = createViewer({ host, scrollElement: stage, pagination: true, initialViewMode: 'continuous' })
    await viewer.load(source)
    viewer.setZoom(2)
    await new Promise((r) => setTimeout(r, 300))
    const pageEl = host.querySelector<HTMLElement>(selector)!
    expect(pageEl.getBoundingClientRect().width).toBeGreaterThan(stage.clientWidth * 1.5) // really wider than the stage
    stage.scrollLeft = stage.scrollWidth
    const sr = stage.getBoundingClientRect()
    const pr = pageEl.getBoundingClientRect()
    expect(Math.abs(pr.right - sr.right)).toBeLessThan(stage.offsetWidth - stage.clientWidth + 2) // the stage reaches the page's right edge
    // ... and the page is drawn there (not clipped away by the boundary around it).
    const hit = document.elementFromPoint(sr.right - 20 - (stage.offsetWidth - stage.clientWidth), sr.top + 60)
    expect(hit && pageEl.contains(hit)).toBe(true)
    // Left edge too.
    stage.scrollLeft = 0
    const hitLeft = document.elementFromPoint(stage.getBoundingClientRect().left + 8, stage.getBoundingClientRect().top + 60)
    expect(hitLeft && pageEl.contains(hitLeft)).toBe(true)
  }

  it('docx', async () => zoomedEdgeReachable(docxUrl, '.odv-docx section'))
  it('pptx', async () => zoomedEdgeReachable(pptxUrl, '.pptx-preview-slide-wrapper'))
})

describe('pdf: a link annotation far outside its page cannot take the clicks of the page around the viewer', () => {
  /** One 200x200 page with a link whose rectangle is 20000 points wide and tall, centred on it. */
  function pdfWithHugeLink(): Uint8Array {
    const objs = [
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R /Resources << >> /Annots [5 0 R] >>',
      '<< /Length 0 >>\nstream\n\nendstream',
      '<< /Type /Annot /Subtype /Link /Rect [-10000 -10000 10000 10000] /Border [0 0 0] /A << /S /URI /URI (https://example.com/) >> >>',
    ]
    let out = '%PDF-1.4\n'
    const offsets: number[] = []
    objs.forEach((o, i) => {
      offsets.push(out.length)
      out += `${i + 1} 0 obj\n${o}\nendobj\n`
    })
    const xref = out.length
    out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offsets.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('')
    out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
    return new TextEncoder().encode(out)
  }

  it('the link is there, and the buttons around the viewer still get their clicks', async () => {
    // A host with no scrolling parent to clip it (the page sits in a plain box): then only the page itself can hold the link.
    const { host, stage } = layout()
    stage.style.overflow = 'visible'
    result = await renderDocument({ container: host, source: pdfWithHugeLink() })
    await until(() => host.querySelector('.annotationLayer a[href]') !== null)
    expect(buttonsOnTop()).toEqual([])
    // Inside the page it is still a link.
    const pr = host.querySelector('.odv-pdf-page')!.getBoundingClientRect()
    expect(document.elementFromPoint(pr.left + pr.width / 2, pr.top + pr.height / 2)?.closest('a[href]')).not.toBeNull()
  })
})

describe('thumbnails: the clone of a page cannot cover the sidebar or the page around it', () => {
  it('a docx page that asks to be position:fixed stays inside its thumbnail', async () => {
    const { host, stage } = layout()
    viewer = createViewer({ host, scrollElement: stage, pagination: true })
    await viewer.load(new File([new Uint8Array(await hostileDocxBytes())], 'a.docx'))
    const thumbs = document.createElement('div')
    thumbs.style.cssText = 'width:140px;height:200px'
    frame!.appendChild(thumbs)
    const strip = createThumbnailStrip(viewer, { container: thumbs, width: 100 })
    try {
      await until(() => thumbs.querySelector('.odv-thumb-content') !== null)
      await new Promise((r) => setTimeout(r, 200))
      expect(buttonsOnTop()).toEqual([])
      const hit = document.elementFromPoint(thumbs.getBoundingClientRect().left + 70, thumbs.getBoundingClientRect().top + 120)
      expect(hit === null || thumbs.contains(hit) || hit === thumbs).toBe(true)
    } finally {
      strip.destroy()
    }
  })
})

describe('print: the copy handed to the print frame is not clipped by the on-screen boundary', () => {
  it('prints a markdown article without the containment, and with all its text', async () => {
    const { host } = await openViewer(md('<div style="width:1500px">wide</div>\n\n' + 'paragraph\n\n'.repeat(30)))
    const article = host.querySelector<HTMLElement>('article')!
    expect(article.style.getPropertyValue('contain')).toBe('paint') // on screen
    let printed: { contain: string; overflow: string; text: number } | undefined
    await new Promise<void>((resolve, reject) => {
      printDocument({ type: 'markdown', host, pages: [] } as Parameters<typeof printDocument>[0])
      const frames = document.querySelectorAll('iframe')
      const win = frames[frames.length - 1]!.contentWindow!
      win.print = () => {
        const a = win.document.querySelector('article')!
        printed = {
          contain: getComputedStyle(a).contain,
          overflow: getComputedStyle(a).overflowX,
          text: (a.textContent!.match(/paragraph/g) ?? []).length,
        }
        resolve()
      }
      setTimeout(() => reject(new Error('print() was never called')), 4000)
    })
    document.querySelectorAll('iframe').forEach((f) => f.remove())
    expect(printed).toEqual({ contain: 'none', overflow: 'visible', text: 30 })
    expect(article.style.getPropertyValue('contain')).toBe('paint') // the live view is untouched
  })
})
