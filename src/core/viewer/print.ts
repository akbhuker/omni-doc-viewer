import { getInjectedCss, getStyleNonce } from '../styles'
import { releaseConfinement } from '../contain'
import { PRINT_TABLE_CSS } from '../table/print'
import { resolveDocumentUrl, type DocumentBlobInput } from './download'
import { WATERMARK_FIXED_HTML, WATERMARK_PRINT_HTML, hardenPrintWatermarks, type ResolvedWatermark } from './watermark'
import type { RenderResult } from '../types'

/** Upper bound on waiting for images before printing anyway. */
const IMAGE_WAIT_MS = 5000
/** Resolution of the page images used to print a watermarked PDF. */
const PRINT_DPI = 150
/** Printable width / height of an A4 sheet inside the 12mm margins, in CSS px (what a page is scaled to fit). */
const FIT_WIDTH = 680
const FIT_HEIGHT = 1030

export interface PrintInput extends DocumentBlobInput {
  /** Element containing the rendered document (non-PDF formats). */
  host: HTMLElement | null
  /** Page elements, so hidden (paged-mode) pages can be included. */
  pages?: HTMLElement[]
  /**
   * Complete printable HTML from the renderer (`RenderResult.getPrintHtml`).
   * When present it is printed instead of the host DOM.
   */
  printHtml?: string
  /** CSP nonce for the stylesheet injected into the print frame. */
  nonce?: string
  /**
   * Watermark to print. Other formats print their DOM, which already carries
   * the overlays; a PDF is normally printed from the original file (which has
   * no watermark), so with this set it is printed as page images instead, see
   * {@link printPdfPages}.
   */
  watermark?: ResolvedWatermark | null
  /**
   * PDF only: the document has highlights. They are drawn by the viewer over the pages, not written into the file,
   * so (like a watermark) they are printed by rendering the pages to images with them painted in.
   */
  annotated?: boolean
  /** PDF only: rasterizes a page (`RenderResult.renderPageImage`); needed to print a watermark. */
  renderPageImage?: RenderResult['renderPageImage']
  /** PDF only: number of pages to print as images. */
  pageCount?: number
  /** PDF only: the engine scale of the on-screen pages at 100% zoom (default 1.5), to keep the watermark proportional. */
  baseScale?: number
  /** Stops a watermarked PDF print that is still rasterizing pages. */
  signal?: AbortSignal
  /** Reports why a print could not be done as asked (e.g. `print/watermark-failed`). */
  onWarning?: (warning: { code: string; message: string }) => void
}

/**
 * Print the document. PDFs are printed from the original bytes via the
 * browser's PDF viewer in a hidden iframe (same-origin Blob URL, so
 * `contentWindow.print()` is allowed); other formats print their rendered DOM.
 * `@page { margin: 0 }` suppresses the browser's date/URL header and footer.
 */
export function printDocument(input: PrintInput): void {
  if (input.type === 'pdf') {
    if (input.watermark || input.annotated) {
      if (input.renderPageImage && input.pageCount) {
        void printPdfPages(input)
        return
      }
      // A custom PDF renderer without page images: the original file is all we can print.
      if (input.watermark) {
        input.onWarning?.({
          code: 'print/watermark-skipped',
          message: 'This PDF renderer cannot rasterize pages, so the watermark is not applied to the printout.',
        })
      }
    }
    printPdfFile(input)
    return
  }
  printDom(input)
}

/** The browser prints a PDF straight from the file, in a hidden iframe. Neither watermark nor highlights are in it. */
function printPdfFile(input: PrintInput): void {
  const { url, release } = resolveDocumentUrl(input)
  const iframe = document.createElement('iframe')
  iframe.setAttribute('aria-hidden', 'true')
  iframe.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0'
  iframe.src = url
  iframe.onload = () => {
    try {
      iframe.contentWindow?.focus()
      iframe.contentWindow?.print()
    } catch {
      /* blocked print — nothing else we can do */
    }
    setTimeout(() => {
      iframe.remove()
      release()
    }, 60_000)
  }
  document.body.appendChild(iframe)
}

function printDom(input: PrintInput): void {
  const { host, pages = [] } = input
  if (!host && input.printHtml == null) return

  let content: string
  let naturalW = 0
  let fixedWatermark = false
  if (input.printHtml != null) {
    // Renderer-provided complete markup (virtualized tables): print that, not the DOM window.
    content = input.printHtml
    fixedWatermark = !!input.watermark
  } else {
    // Work on a clone so the live view is never touched (not even briefly).
    const live = host!
    const clone = live.cloneNode(true) as HTMLElement
    // On screen the document is held inside its area (see `confine`). The print frame is a hidden document of its
    // own that nothing can draw over the page from, and a box that keeps its content to its own width would only
    // risk cutting a long document off at the first sheet, so the copy is printed without that boundary.
    releaseConfinement(clone)
    // The clone has the same shape, so a path of child indexes finds a live node's twin.
    const twin = (el: Element): Element | undefined => {
      const path: number[] = []
      for (let n: Element | null = el; n && n !== live; n = n.parentElement) {
        if (!n.parentElement) return undefined
        path.unshift(Array.prototype.indexOf.call(n.parentElement.children, n))
      }
      let out: Element | undefined = clone
      for (const i of path) out = out?.children[i]
      return out
    }
    // In paged mode the non-current pages are `display:none` in the live view:
    // reveal them in the clone so PRINT gets every page.
    for (const el of pages) {
      if (el.style.display !== 'none') continue
      const t = el === live ? clone : twin(el)
      if (t instanceof HTMLElement) t.style.display = ''
    }
    // innerHTML doesn't carry canvas pixels: swap each canvas for an <img> of it.
    const liveCanvases = Array.from(live.querySelectorAll('canvas'))
    const cloneCanvases = Array.from(clone.querySelectorAll('canvas'))
    liveCanvases.forEach((c, i) => {
      const t = cloneCanvases[i]
      if (!t || !c.width || !c.height) return
      let url: string
      try {
        url = c.toDataURL()
      } catch {
        return // tainted canvas: leave it (prints blank) rather than fail the print
      }
      const img = document.createElement('img')
      img.src = url
      if (c.className) img.className = c.className
      if (t.getAttribute('style')) img.setAttribute('style', t.getAttribute('style')!)
      // Rendered CSS size: computed style (not transform-affected), else the canvas' own size.
      const cs = getComputedStyle(c)
      const w = parseFloat(cs.width)
      const h = parseFloat(cs.height)
      if (!img.style.width) img.style.width = `${w > 0 ? w : c.width}px`
      if (!img.style.height) img.style.height = `${h > 0 ? h : c.height}px`
      t.replaceWith(img)
    })
    if (input.watermark) {
      // The clones of the live overlays are placeholders: the frame swaps in its own, see `hardenPrintWatermarks`.
      clone.querySelectorAll('[data-odv-watermark]').forEach((el) => {
        el.removeAttribute('style')
        el.className = 'odv-watermark odv-watermark-print'
      })
      // An overlay over the whole host (markdown, text, ...) becomes the per-sheet one, see WATERMARK_FIXED_HTML.
      for (const el of Array.from(clone.children)) {
        if (!el.hasAttribute('data-odv-watermark')) continue
        el.remove()
        fixedWatermark = true
      }
    }
    content = clone.innerHTML
    // Largest natural (zoom-independent) page width, so we can scale to fit paper.
    // Measured on the live elements: hidden pages have no layout box, but their
    // inline style.width (or canvas/image intrinsic size) is still readable.
    const dpr = window.devicePixelRatio || 1
    for (const el of pages.length ? pages : [live]) {
      const c = el.querySelector?.('canvas') as HTMLCanvasElement | null
      const i = el.querySelector?.('img:not([data-odv-watermark])') as HTMLImageElement | null
      const w =
        (c && c.width / dpr) ||
        (el.style?.width && cssPx(el.style.width)) ||
        (i && i.naturalWidth) ||
        el.getBoundingClientRect().width
      naturalW = Math.max(naturalW, w || 0)
    }
  }

  printInFrame({ content, naturalW, naturalH: 0, nonce: input.nonce, watermark: input.watermark, fixedWatermark })
}

const PX_PER_UNIT: Record<string, number> = { '': 1, px: 1, pt: 96 / 72, pc: 16, in: 96, cm: 96 / 2.54, mm: 96 / 25.4 }

/** An inline CSS length in px (DOCX pages are sized in `pt`); 0 for anything else (%, auto, ...). */
function cssPx(value: string): number {
  const m = /^\s*([\d.]+)\s*([a-z]*)\s*$/i.exec(value)
  return m ? parseFloat(m[1]!) * (PX_PER_UNIT[m[2]!.toLowerCase()] ?? 0) : 0
}

interface FrameInput {
  content: string
  /** Widest page in CSS px, to scale it into the printable width. */
  naturalW: number
  /** Tallest page in CSS px (0 = unknown), so a page that is taller than wide still fits one sheet. */
  naturalH: number
  nonce?: string
  watermark?: ResolvedWatermark | null
  /** Also lay the watermark over every printed sheet (for content that is not made of pages). */
  fixedWatermark?: boolean
  /** Watermark size relative to its on-screen size (page images are printed smaller than on screen). */
  watermarkScale?: number
  extraCss?: string
  /** Called once the frame is torn down (release object URLs here). */
  onClosed?: () => void
}

/**
 * A DOCX page is a fixed-size box, so it is printed as a sheet of its own:
 * left to flow, each page straddles two sheets (and 4 pages print as 5). The
 * on-screen shadow is dropped to save ink.
 */
const DOCX_PRINT_CSS = ['odv-docx-content-wrapper', 'docx-wrapper']
  .map(
    (w) =>
      `.odv-print .${w}>section{break-after:page;page-break-after:always;break-inside:avoid;page-break-inside:avoid;box-shadow:none!important}` +
      `.odv-print .${w}>section:last-of-type{break-after:auto;page-break-after:auto}`,
  )
  .join('')

/**
 * Pages and slides are `content-visibility:auto` on screen, so the browser
 * can skip the ones far from the viewport. A printout has no viewport: lay
 * out and paint all of them.
 */
const PRINT_VISIBLE_CSS =
  '.odv-print section,.odv-print .pptx-preview-slide-wrapper{content-visibility:visible!important;contain-intrinsic-size:none!important}'

/** Write `content` into a hidden iframe, wait for its images, and print it. */
function printInFrame(input: FrameInput): void {
  const { content, naturalW, naturalH } = input
  // Fit the widest (and tallest) page into the printable area (~A4 portrait minus margins).
  const fit = Math.min(1, naturalW > 0 ? FIT_WIDTH / naturalW : 1, naturalH > 0 ? FIT_HEIGHT / naturalH : 1)

  const iframe = document.createElement('iframe')
  iframe.setAttribute('aria-hidden', 'true')
  iframe.style.cssText =
    'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden'
  document.body.appendChild(iframe)
  const cw = iframe.contentWindow
  if (!cw) {
    iframe.remove()
    input.onClosed?.()
    return
  }
  const styles = getInjectedCss()
  const nonce = input.nonce ?? getStyleNonce()
  const nonceAttr = nonce ? ` nonce="${nonce}"` : ''
  cw.document.open()
  cw.document.write(
    `<!doctype html><html><head><meta charset="utf-8"><style${nonceAttr}>${styles}\n${PRINT_TABLE_CSS}\n${input.extraCss ?? ''}\n` +
      // `@page{margin:0}` makes the browser drop its default header/footer
      // (date, URL, page number); body padding restores readable margins.
      // `box-decoration-break:clone` repeats that padding at every page break:
      // without it only the first sheet's top and the last sheet's bottom have
      // a margin, and the sheets in between print flush to the paper edge.
      `@page{margin:0}html,body{margin:0}` +
      `body{padding:12mm;box-decoration-break:clone;-webkit-box-decoration-break:clone;font-family:Arial,Helvetica,system-ui,sans-serif}` +
      // Print background colors/images (slides, highlights) — browsers omit
      // them by default.
      `*{-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important}` +
      // `zoom` (not transform) so layout reflows and page breaks stay correct.
      `.odv-print{zoom:${fit};position:relative}.odv-print .odv-pptx{display:block}` +
      `.odv-print .pptx-preview-slide-wrapper{break-inside:avoid;page-break-inside:avoid}` +
      DOCX_PRINT_CSS +
      PRINT_VISIBLE_CSS +
      `</style></head><body><div class="odv-print">${content}</div>${input.fixedWatermark ? WATERMARK_FIXED_HTML : ''}</body></html>`,
  )
  cw.document.close()
  // Swap the placeholders for hardened overlays, now that the document exists (CSSOM styles pass a strict CSP).
  if (input.watermark) hardenPrintWatermarks(cw.document, input.watermark, input.watermarkScale ?? 1)
  const cleanup = () =>
    setTimeout(() => {
      iframe.remove()
      input.onClosed?.()
    }, 1000)
  let printed = false
  const fire = () => {
    if (printed) return
    printed = true
    try {
      cw.focus()
      cw.print()
    } catch {
      /* ignore */
    }
    cleanup()
  }
  // Images (canvas snapshots, slide media) may still be loading/decoding when
  // `load` fires or the fallback timer elapses; printing earlier gives blanks.
  const imagesReady = (): Promise<unknown> =>
    Promise.all(
      Array.from(cw.document.querySelectorAll('img'), (img) =>
        img.complete
          ? (img.decode?.() ?? Promise.resolve()).catch(() => undefined)
          : new Promise<void>((resolve) => {
              img.addEventListener('load', () => resolve(), { once: true })
              img.addEventListener('error', () => resolve(), { once: true })
            }),
      ),
    )
  let started = false
  const start = () => {
    if (started) return
    started = true
    // Bounded wait: a stuck image must not block printing forever.
    const cap = new Promise((r) => setTimeout(r, IMAGE_WAIT_MS))
    Promise.race([Promise.resolve().then(imagesReady), cap]).then(fire, fire)
  }
  cw.onafterprint = () => iframe.remove()
  iframe.onload = start
  // Fallback in case `load` already fired before the handler was attached.
  setTimeout(start, 700)
}

/** CSS for the page images of {@link printPdfPages}: one per printed page, the overlay sized by the image. */
const PDF_IMAGE_PAGE_CSS =
  '.odv-print-pdfpage{position:relative;display:block;width:fit-content;max-width:100%;' +
  'break-after:page;page-break-after:always}' +
  '.odv-print-pdfpage:last-child{break-after:auto;page-break-after:auto}' +
  '.odv-print-pdfpage img{display:block;max-width:100%;height:auto}'

/**
 * Print a PDF with its watermark and/or highlights. The browser prints a PDF straight from the
 * file (see {@link printDocument}), which has neither, so every page is
 * rendered to a ~150 dpi image (one at a time, to bound memory; the renderer paints the
 * highlights into it), the watermark
 * overlay is laid over each, and the result is printed from the hidden frame
 * like any other DOM. Slower and larger than the direct print, and the printed
 * text is no longer selectable; used only when a watermark is set or the document has highlights.
 */
async function printPdfPages(input: PrintInput): Promise<void> {
  const { watermark, renderPageImage, pageCount = 0, signal } = input
  const urls: string[] = []
  const release = (): void => urls.forEach((u) => URL.revokeObjectURL(u))
  try {
    const pages: string[] = []
    let widest = 0
    let tallest = 0
    for (let n = 1; n <= pageCount; n++) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
      const { blob, width, height } = await renderPageImage!(n, { dpi: PRINT_DPI, signal })
      const url = URL.createObjectURL(blob)
      urls.push(url)
      widest = Math.max(widest, width)
      tallest = Math.max(tallest, height)
      pages.push(
        `<div class="odv-print-pdfpage"><img src="${url}" width="${Math.round(width)}" height="${Math.round(height)}" alt="">` +
          `${watermark ? WATERMARK_PRINT_HTML : ''}</div>`,
      )
    }
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
    printInFrame({
      content: pages.join(''),
      naturalW: widest,
      naturalH: tallest,
      nonce: input.nonce,
      watermark,
      // On screen the page is drawn at (engine scale) px per point; here at 96/72.
      watermarkScale: 96 / 72 / (input.baseScale ?? 1.5),
      extraCss: PDF_IMAGE_PAGE_CSS,
      onClosed: release,
    })
  } catch (err) {
    release()
    if (signal?.aborted || (err instanceof DOMException && err.name === 'AbortError')) return
    const why = err instanceof Error ? err.message : String(err)
    if (!watermark) {
      // Only highlights were at stake: print the file without them rather than nothing.
      input.onWarning?.({ code: 'print/annotations-skipped', message: `Could not render the PDF pages to print the highlights: ${why}` })
      printPdfFile(input)
      return
    }
    // Never fall back to the unwatermarked file: that would silently defeat the watermark.
    input.onWarning?.({
      code: 'print/watermark-failed',
      message: `Could not render the PDF pages for a watermarked print: ${why}`,
    })
  }
}
