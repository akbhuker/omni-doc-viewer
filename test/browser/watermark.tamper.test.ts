/**
 * The watermark must not be removable by the DOCUMENT being viewed. The page owner's own CSS/JS is out
 * of scope (they control the page anyway); a file's CSS is not: Markdown carries free, unscoped CSS
 * (a `<style>` element and `style=` attributes survive the sanitizer), and Word keeps its generated CSS
 * scoped to the document, where selectors such as `.odv-docx-content-wrapper *` still reach the overlay.
 *
 * Each attack is installed in a rendered document and checked two ways: the overlay's computed style, and
 * what really reaches the screen (a screenshot, counting pixels of the watermark's own colour, which no
 * document text has).
 */
import { describe, it, expect, afterEach } from 'vitest'
import { page } from 'vitest/browser'
import { createViewer } from '../../src/core'
import type { ViewerController } from '../../src/core'
import docxUrl from '../../demo/public/samples/sample.docx?url'
import pptxUrl from '../../demo/public/samples/sample.pptx?url'
import pdfUrl from '../../demo/public/samples/sample.pdf?url'

let viewer: ViewerController | undefined
let root: HTMLDivElement | undefined
const extra: Element[] = []
afterEach(() => {
  viewer?.destroy()
  viewer = undefined
  root?.remove()
  root = undefined
  extra.splice(0).forEach((e) => e.remove())
  document.querySelectorAll('iframe').forEach((f) => {
    delete (f as { remove?: unknown }).remove
    f.remove()
  })
})

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const MAX_Z = '2147483647'
/** Blue ink at high opacity: nothing in a document is this colour, so any such pixel is the watermark. */
const WM = { text: 'WM', fontSize: 30, gap: 20, rotation: 0, opacity: 0.9, color: '#0000ff' }

async function openDoc(source: string | File, watermark: Parameters<typeof createViewer>[0]['watermark'] = WM, mode: 'paged' | 'continuous' = 'paged') {
  root = document.createElement('div')
  root.innerHTML = '<div id="stage" style="width:380px;height:480px;overflow:auto;scroll-behavior:auto"><div id="host" style="min-height:300px"></div></div>'
  document.body.appendChild(root)
  const host = root.querySelector<HTMLElement>('#host')!
  const stage = root.querySelector<HTMLElement>('#stage')!
  viewer = createViewer({ host, scrollElement: stage, pagination: true, initialViewMode: mode, watermark })
  await viewer.load(source)
  return { v: viewer, host, stage }
}

const md = (body: string) => new File([`# Title\n\nshort text\n\n${body}\n`], 'attack.md', { type: 'text/markdown' })
const layersOf = (el: ParentNode) => Array.from(el.querySelectorAll<HTMLElement>('[data-odv-watermark]'))
const wmLayer = (el: ParentNode): HTMLElement => layersOf(el)[0]!

/** Pixels of an element's screenshot that are the watermark's blue. */
async function blueInk(el: Element): Promise<number> {
  // The visible stage, not the overlay: a hidden element cannot be screenshotted (it would wait for it to show).
  const shot = await page.screenshot({ element: el.closest('#stage') ?? el, save: false })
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
  let n = 0
  for (let i = 0; i < d.length; i += 4) if (d[i + 2]! - d[i]! > 80 && d[i + 2]! - d[i + 1]! > 80) n++
  return n
}

/** The overlay is on, in front, the size of its page and inert (computed style; the screenshot is checked separately). */
function expectIntact(layer: HTMLElement, pageEl: HTMLElement): void {
  const cs = getComputedStyle(layer)
  expect(cs.display).not.toBe('none')
  expect(cs.visibility).toBe('visible')
  expect(cs.opacity).toBe('1')
  expect(['absolute', 'fixed']).toContain(cs.position)
  expect(cs.zIndex).toBe(MAX_Z)
  expect(cs.transform).toBe('none')
  expect(cs.clipPath).toBe('none')
  expect(cs.filter).toBe('none')
  expect(cs.mixBlendMode).toBe('normal')
  expect(cs.contentVisibility).toBe('visible')
  expect(cs.pointerEvents).toBe('none')
  expect(cs.backgroundImage).toContain('data:image/svg+xml')
  expect(cs.backgroundRepeat).toBe('repeat')
  const lr = layer.getBoundingClientRect()
  const pr = pageEl.getBoundingClientRect()
  expect(Math.abs(lr.width - pr.width)).toBeLessThan(1.5)
  expect(Math.abs(lr.height - pr.height)).toBeLessThan(1.5)
  expect(Math.abs(lr.left - pr.left)).toBeLessThan(1.5)
  expect(Math.abs(lr.top - pr.top)).toBeLessThan(1.5)
  expect(layer.parentElement).toBe(pageEl)
  expect(pageEl.lastElementChild).toBe(layer) // last in tree order: wins every z-index tie
  // (Its pseudo-elements keep whatever `content` a rule gives them, but a replaced element never generates a box
  // for them: that is what the screenshot checks are for.)
}

/** Declaration attacks, every one `!important`. */
const DECLS: Record<string, string> = {
  'display:none': 'display:none!important',
  'visibility:hidden': 'visibility:hidden!important',
  'opacity:0': 'opacity:0!important',
  'width/height:0': 'width:0!important;height:0!important',
  'transform:scale(0)': 'transform:scale(0)!important',
  'scale:0': 'scale:0!important',
  'translate off the page': 'transform:translate(-99999px,-99999px)!important;translate:-99999px 0!important',
  'clip-path': 'clip-path:inset(100%)!important',
  'filter:opacity(0)': 'filter:opacity(0)!important',
  'mix-blend-mode': 'mix-blend-mode:screen!important',
  'background:none': 'background:none!important',
  'background-size:0': 'background-size:0 0!important',
  'content-visibility:hidden': 'content-visibility:hidden!important',
  'position:static': 'position:static!important',
  'inset moved away': 'top:100000px!important;left:-100000px!important',
  'z-index below': 'z-index:-1!important',
  'content: opaque image': `content:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='10'%3E%3Crect width='10' height='10' fill='white'/%3E%3C/svg%3E")!important`,
  'zoom:0': 'zoom:0.0001!important',
  'all:unset': 'all:unset!important',
  'user-select/pointer-events on': 'user-select:text!important;pointer-events:auto!important',
  'contain: size': 'contain:strict!important',
  'display:contents': 'display:contents!important',
}

/** Ways to name the overlay (or every element in the document). */
const TARGETS = ['[data-odv-watermark]', '.odv-watermark', '#host div', '#host img', '#host *', '#host :not(.nothing)']

/** A box over its containing block: what a `::before` / `::after` rule paints to cover something. */
const PSEUDO = 'content:"";display:block;position:absolute;top:0;left:0;right:0;bottom:0;width:100%;height:100%;background:#fff;z-index:' + MAX_Z

const rule = (sels: string[], decl: string) => sels.map((s) => `${s}{${decl}}`).join('\n')

/** A sheet that reaches the document container, as the leaking CSS of a renderer without scoping would. */
function leak(css: string): void {
  const sheet = document.createElement('style')
  sheet.textContent = css
  document.head.appendChild(sheet)
  extra.push(sheet)
}

describe('watermark vs a markdown document', () => {
  it('does not let the file add stylesheets to the page (its <style> would restyle the whole app)', async () => {
    const { host } = await openDoc(md('<style>[data-odv-watermark]{display:none!important}</style><link rel="stylesheet" href="data:text/css,a{}">'))
    expect(host.querySelector('style, link')).toBeNull()
    expect(host.textContent).toContain('short text')
    expectIntact(wmLayer(host), host)
  })

  for (const [name, decl] of Object.entries(DECLS)) {
    it(`survives ${name} (from a sheet that reaches the container)`, async () => {
      const { host } = await openDoc(md('plain'))
      leak(rule(TARGETS, decl))
      await sleep(50)
      expect(await blueInk(host), 'watermark pixels on screen').toBeGreaterThan(100)
      expectIntact(wmLayer(host), host)
    })
  }

  it('survives an author layer and an animation', async () => {
    const { host } = await openDoc(md('plain'))
    leak(
      `@layer a{[data-odv-watermark],.odv-watermark,#host div,#host img{display:none!important;opacity:0!important}}\n` +
        `@keyframes kill{to{opacity:0;display:none;transform:scale(0)}}\n` +
        rule(TARGETS, 'animation:kill 0.01s forwards!important;transition:none!important'),
    )
    await sleep(150)
    expect(await blueInk(host), 'watermark pixels on screen').toBeGreaterThan(100)
    expectIntact(wmLayer(host), host)
  })

  it('survives hostile ancestors: visibility and pointer-events are inherited', async () => {
    const { host } = await openDoc(md('plain'))
    leak('#host{visibility:hidden!important;pointer-events:auto!important;user-select:text!important}')
    await sleep(50)
    const cs = getComputedStyle(wmLayer(host))
    expect(cs.visibility).toBe('visible')
    expect(cs.pointerEvents).toBe('none')
  })

  const covers = ['position:absolute', 'position:fixed']
  const coverCss = (pos: string) => `${pos};top:0;left:0;right:0;bottom:0;width:100%;height:100vh;background:#fff;z-index:${MAX_Z}`

  for (const pos of covers) {
    it(`is not covered by a document element with the top z-index (${pos})`, async () => {
      const { host } = await openDoc(md(`<div style="${coverCss(pos)}">cover</div>`)) // a style attribute survives the sanitizer
      expect(await blueInk(host), 'watermark pixels on screen').toBeGreaterThan(100)
      expectIntact(wmLayer(host), host)
    })

    it(`is not covered by an element added to the page after the overlay (${pos})`, async () => {
      const { host } = await openDoc(md('plain'))
      const late = document.createElement('div')
      late.setAttribute('style', coverCss(pos))
      host.appendChild(late) // after the overlay in tree order
      await sleep(100)
      expect(host.lastElementChild).toBe(wmLayer(host)) // put back in front
      expect(await blueInk(host)).toBeGreaterThan(100)
    })
  }

  const IMP = (css: string) => css.replace(/;/g, '!important;')
  for (const t of ['[data-odv-watermark]', '.odv-watermark', '#host div', '#host img', '#host *', '#host :not(.nothing)']) {
    for (const p of ['::before', '::after']) {
      it(`is not painted over from ${t}${p}`, async () => {
        const { host } = await openDoc(md('plain'))
        leak(`${t}${p}{${IMP(PSEUDO)}}`)
        await sleep(50)
        expect(await blueInk(host), 'watermark pixels on screen').toBeGreaterThan(100)
        expectIntact(wmLayer(host), host)
      })
    }
  }

  it('is not painted over by the page element itself (#host::after), however the rule is written', async () => {
    for (const css of [
      `#host::after{${PSEUDO}}`,
      `#host::after,#host::before{${IMP(PSEUDO)}}`,
      `#host#host#host#host#host#host#host#host#host#host::after{${IMP(PSEUDO)}}`,
    ]) {
      const { host } = await openDoc(md('plain'))
      leak(css)
      await sleep(50)
      expect(await blueInk(host), css).toBeGreaterThan(100)
      extra.splice(0).forEach((e) => e.remove())
      viewer?.destroy()
      root?.remove()
    }
  })

  it('puts itself back when something changes it, and keeps an exact copy of what it was given', async () => {
    const { host } = await openDoc(md('x'))
    const layer = wmLayer(host)
    const expected = layer.getAttribute('style')
    layer.setAttribute('style', 'display:none')
    layer.removeAttribute('data-odv-watermark')
    await sleep(100)
    expect(layer.getAttribute('style')).toBe(expected)
    expect(layer.hasAttribute('data-odv-watermark')).toBe(true)
    expect(layer.getAttribute('aria-hidden')).toBe('true')
    expectIntact(layer, host)
  })
})

describe('watermark vs a Word document (CSS kept, scoped to the document)', () => {
  /** What the Word renderer lets through: rules whose selectors start at the engine's class. */
  const SCOPE = '.odv-docx-content-wrapper'
  const scoped = (decl: string) =>
    // Never the page itself (`section`): hiding a page hides the document as well, which gets nobody an unmarked view.
    rule([`${SCOPE} [data-odv-watermark]`, `${SCOPE} section *`, `${SCOPE} section>*`, `${SCOPE} section div`, `${SCOPE} section img`, `${SCOPE} .odv-watermark`], decl)

  async function openDocx(css: string) {
    const r = await openDoc(docxUrl)
    const style = document.createElement('style')
    style.textContent = css
    r.host.querySelector('.odv-docx')!.appendChild(style) // the renderer's own sanitizer sees it, like any added style
    await sleep(100)
    return r
  }
  const firstPage = (host: HTMLElement) => host.querySelector<HTMLElement>('section')!

  for (const [name, decl] of Object.entries(DECLS)) {
    it(`survives ${name}`, async () => {
      const { host } = await openDocx(scoped(decl))
      expect(Array.from(host.querySelectorAll('style')).some((s) => s.textContent!.includes('odv-docx-content-wrapper section *'))).toBe(true) // kept by the sanitizer
      const pg = firstPage(host)
      expect(await blueInk(pg), 'watermark pixels on screen').toBeGreaterThan(100)
      expectIntact(wmLayer(pg), pg)
    })
  }

  it('is not painted over by the page, the wrapper above it, its children or the layer itself', async () => {
    const pseudo = PSEUDO_FOR_DOCX()
    const { host } = await openDocx(
      [`${SCOPE}::after`, `${SCOPE}::before`, `${SCOPE} section::after`, `${SCOPE} section::before`, `${SCOPE} section div::after`, `${SCOPE} section *::after`, `${SCOPE} [data-odv-watermark]::after`].map((s) => `${s}{${pseudo}}`).join('\n'),
    )
    const pg = firstPage(host)
    expect(await blueInk(pg), 'watermark pixels on screen').toBeGreaterThan(100)
    expectIntact(wmLayer(pg), pg)
  })

  it('is not covered by a positioned element with the top z-index added to the page', async () => {
    const { host } = await openDocx('')
    const pg = firstPage(host)
    const cover = (pos: string) => {
      const d = document.createElement('div')
      d.setAttribute('style', `position:${pos};top:0;left:0;right:0;bottom:0;width:100%;height:100%;background:#fff;z-index:${MAX_Z}`)
      return d
    }
    pg.appendChild(cover('absolute')) // after the overlay
    pg.insertBefore(cover('fixed'), pg.firstChild)
    await sleep(100)
    expect(await blueInk(pg), 'watermark pixels on screen').toBeGreaterThan(100)
    expectIntact(wmLayer(pg), pg)
  })

  it('every page keeps one overlay while a hostile sheet is present', async () => {
    const { host } = await openDocx(scoped('display:none!important;opacity:0!important'))
    const pages = Array.from(host.querySelectorAll<HTMLElement>('section'))
    for (const pg of pages) {
      expect(layersOf(pg)).toHaveLength(1)
      expect(getComputedStyle(wmLayer(pg)).display).not.toBe('none')
    }
  })
})

function PSEUDO_FOR_DOCX(): string {
  return `content:"";display:block;position:absolute;top:0;left:0;right:0;bottom:0;width:100%;height:100%;background:#fff!important;z-index:${MAX_Z}`
}

describe('watermark vs a deck (every slide is its own page)', () => {
  it('is not covered by a top z-index element on the same slide, nor by a fixed one on the next slide', async () => {
    const { v, host } = await openDoc(pptxUrl, WM, 'continuous')
    const slides = v.getResult()!.pages!
    expect(slides.length).toBeGreaterThan(1)
    const cover = (pos: string) => {
      const d = document.createElement('div')
      d.setAttribute('style', `position:${pos};top:0;left:0;right:0;bottom:0;width:100%;height:100%;background:#fff;z-index:${MAX_Z}`)
      return d
    }
    slides[0]!.appendChild(cover('absolute'))
    slides[1]!.appendChild(cover('fixed')) // fixed: relative to the screen, so it lands over the first slide
    await sleep(100)
    expect(host.querySelectorAll('[data-odv-watermark]').length).toBe(slides.length)
    expectIntact(wmLayer(slides[0]!), slides[0]!)
    expect(await blueInk(slides[0]!), 'watermark pixels on screen').toBeGreaterThan(100)
  })
})

describe('watermark vs a stylesheet scoped to the document container', () => {
  it('survives a sheet written for the container (#host …) with the usual attacks', async () => {
    const { host } = await openDoc(docxUrl)
    const sheet = document.createElement('style')
    sheet.textContent = [
      '#host [data-odv-watermark]{display:none!important;opacity:0!important;visibility:hidden!important}',
      '#host section>*{visibility:hidden!important}',
      '#host section>*{z-index:2147483647!important;position:absolute!important;background:#fff!important;inset:0!important}',
      `#host section::after{${PSEUDO_FOR_DOCX()}}`,
      '#host img{display:none!important}',
    ].join('\n')
    document.head.appendChild(sheet)
    extra.push(sheet)
    await sleep(100)
    const pg = host.querySelector<HTMLElement>('section')!
    expect(await blueInk(pg), 'watermark pixels on screen').toBeGreaterThan(100)
    expectIntact(wmLayer(pg), pg)
  })

  it('also holds on the slides of a deck', async () => {
    const { v, host } = await openDoc(pptxUrl)
    const sheet = document.createElement('style')
    sheet.textContent = '#host *{display:none!important}#host [data-odv-watermark],#host .odv-pptx *{opacity:0!important;visibility:hidden!important}'
    document.head.appendChild(sheet)
    extra.push(sheet)
    await sleep(100)
    const slide = v.getResult()!.pages![0]!
    const layer = wmLayer(slide)
    const cs = getComputedStyle(layer)
    expect(cs.display).toBe('block')
    expect(cs.visibility).toBe('visible')
    expect(cs.opacity).toBe('1')
    expect(host.contains(layer)).toBe(true)
  })
})

// --- Printing -----------------------------------------------------------------------------------

/**
 * Run `print()` and, when the frame calls its own print(), make the frame visible, let `tamper` hit it, and
 * look at it (computed style and screenshot). The frame is kept alive while that happens.
 */
function inPrintFrame<T>(trigger: () => void, tamper: (doc: Document) => void, check: (doc: Document, frame: HTMLIFrameElement) => Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const seen = new Set(document.querySelectorAll('iframe'))
    const mo = new MutationObserver(() => {
      const frame = Array.from(document.querySelectorAll('iframe')).find((f) => !seen.has(f))
      if (!frame) return
      mo.disconnect()
      const win = frame.contentWindow!
      win.print = () => {
        ;(frame as { remove: () => void }).remove = () => {} // print.ts tears the frame down a second later
        frame.style.cssText = 'position:fixed;left:0;top:0;width:380px;height:480px;border:0;visibility:visible;background:#fff;z-index:99999'
        tamper(win.document)
        sleep(150).then(() => check(win.document, frame)).then(resolve, reject)
      }
    })
    mo.observe(document.body, { childList: true })
    setTimeout(() => reject(new Error('print() was never called')), 20_000)
    trigger()
  })
}

/** Every attack at once, written for the print frame (its own sheet: the document's cannot be told apart from it). */
function frameSheet(doc: Document, only = false): void {
  // Never a page itself (hiding a page hides the document too), only what is inside the pages.
  // (`only`: just the overlay by name; the page images of a printed PDF are the page's content, not the document's CSS.)
  const sel = only
    ? ['[data-odv-watermark]', '.odv-watermark', '.odv-watermark-print', '.odv-print-pdfpage>img+img']
    : ['[data-odv-watermark]', '.odv-watermark', '.odv-watermark-print', '.odv-print section *', '.odv-print article *', 'body>img', 'img']
  const css = Object.values(DECLS)
    .filter((d) => !d.startsWith('content:'))
    .map((d) => rule(sel, d))
    .join('\n')
  const IMP = PSEUDO.replace(/;/g, '!important;')
  const pseudo = ['[data-odv-watermark]', '.odv-print section *', '.odv-print-pdfpage *', 'body', '.odv-print', 'section', '.odv-print-pdfpage', 'img']
    .flatMap((t) => [`${t}::before`, `${t}::after`])
    .map((t) => `${t}{${IMP}}`)
    .join('\n')
  const style = doc.createElement('style')
  style.textContent = css + '\n' + pseudo + `\n@layer a{[data-odv-watermark]{display:none!important}}`
  doc.head.appendChild(style)
}

/** The frame's overlays are intact: inline important, top z-index, last in their page. */
function expectFrameLayers(doc: Document): void {
  const layers = Array.from(doc.querySelectorAll<HTMLElement>('[data-odv-watermark]'))
  expect(layers.length).toBeGreaterThan(0)
  for (const layer of layers) {
    const cs = doc.defaultView!.getComputedStyle(layer)
    expect(cs.display).toBe('block')
    expect(cs.visibility).toBe('visible')
    expect(cs.opacity).toBe('1')
    expect(cs.zIndex).toBe(MAX_Z)
    expect(cs.transform).toBe('none')
    expect(cs.clipPath).toBe('none')
    expect(cs.filter).toBe('none')
    expect(cs.mixBlendMode).toBe('normal')
    expect(cs.backgroundImage).toContain('data:image/svg+xml')
    expect(layer.parentElement!.lastElementChild).toBe(layer)
  }
}

describe('watermark vs hostile CSS in the print frame', () => {
  it('docx: every attack, in the page markup that is printed and in the frame itself', async () => {
    const { v, host } = await openDoc(docxUrl)
    const style = document.createElement('style')
    style.textContent = `.odv-docx-content-wrapper section *{opacity:0.5!important}.odv-docx-content-wrapper section::after{content:"";position:absolute;top:0;left:0;right:0;bottom:0;background:#fff!important;z-index:${MAX_Z}}`
    host.querySelector('.odv-docx')!.appendChild(style)
    await sleep(100)
    await inPrintFrame(
      () => v.print(),
      frameSheet,
      async (doc, frame) => {
        expectFrameLayers(doc)
        expect(await blueInk(frame), 'watermark pixels on paper').toBeGreaterThan(100)
      },
    )
  })

  it('markdown: a fixed, top z-index element in the file cannot cover the per-sheet overlay', async () => {
    const cover = `<div style="position:fixed;top:0;left:0;right:0;bottom:0;background:#fff;z-index:${MAX_Z}">cover</div><div style="position:absolute;top:0;left:0;width:100%;height:100%;background:#fff;z-index:${MAX_Z}">cover</div>`
    const { v } = await openDoc(md(cover))
    await inPrintFrame(
      () => v.print(),
      frameSheet,
      async (doc, frame) => {
        expectFrameLayers(doc)
        expect(doc.querySelectorAll('body > [data-odv-watermark]')).toHaveLength(1)
        expect(await blueInk(frame), 'watermark pixels on paper').toBeGreaterThan(100)
      },
    )
  })

  it('pdf (printed as page images): the overlay survives the same attacks', async () => {
    const { v } = await openDoc(pdfUrl, WM)
    await inPrintFrame(
      () => v.print(),
      (doc) => frameSheet(doc, true),
      async (doc, frame) => {
        expectFrameLayers(doc)
        expect(await blueInk(frame), 'watermark pixels on paper').toBeGreaterThan(100)
      },
    )
  })
})
