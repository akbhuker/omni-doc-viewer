import { getInjectedCss, getStyleNonce } from '../styles'
import { PRINT_TABLE_CSS } from '../table/print'
import { resolveDocumentUrl, type DocumentBlobInput } from './download'
import { WATERMARK_PRINT_HTML, watermarkPrintCss, type ResolvedWatermark } from './watermark'
import type { RenderResult } from '../types'

/** Upper bound on waiting for images before printing anyway. */
const IMAGE_WAIT_MS = 5000
/** Resolution of the page images used to print a watermarked PDF. */
const PRINT_DPI = 150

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
   * {@link printWatermarkedPdf}.
   */
  watermark?: ResolvedWatermark | null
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
    if (input.watermark) {
      if (input.renderPageImage && input.pageCount) {
        void printWatermarkedPdf(input)
        return
      }
      // A custom PDF renderer without page images: the original (unwatermarked) file is all we can print.
      input.onWarning?.({
        code: 'print/watermark-skipped',
        message: 'This PDF renderer cannot rasterize pages, so the watermark is not applied to the printout.',
      })
    }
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
    return
  }

  const { host, pages = [] } = input
  if (!host && input.printHtml == null) return

  let content: string
  let naturalW = 0
  if (input.printHtml != null) {
    // Renderer-provided complete markup (virtualized tables): print that, not the DOM window.
    content = input.printHtml
    if (input.watermark) content = `<div class="odv-wm-wrap">${content}${WATERMARK_PRINT_HTML}</div>`
  } else {
    // Work on a clone so the live view is never touched (not even briefly).
    const live = host!
    const clone = live.cloneNode(true) as HTMLElement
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
      // The live overlays carry inline (CSSOM) styles; the frame styles them from a rule instead.
      clone.querySelectorAll('[data-odv-watermark]').forEach((el) => {
        el.removeAttribute('style')
        el.className = 'odv-watermark odv-watermark-print'
      })
    }
    content = clone.innerHTML
    // Largest natural (zoom-independent) page width, so we can scale to fit paper.
    // Measured on the live elements: hidden pages have no layout box, but their
    // inline style.width (or canvas/image intrinsic size) is still readable.
    const dpr = window.devicePixelRatio || 1
    for (const el of pages.length ? pages : [live]) {
      const c = el.querySelector?.('canvas') as HTMLCanvasElement | null
      const i = el.querySelector?.('img') as HTMLImageElement | null
      const w =
        (c && c.width / dpr) ||
        (el.style?.width && parseFloat(el.style.width)) ||
        (i && i.naturalWidth) ||
        el.getBoundingClientRect().width
      naturalW = Math.max(naturalW, w || 0)
    }
  }

  printInFrame({ content, naturalW, nonce: input.nonce, watermark: input.watermark })
}

interface FrameInput {
  content: string
  /** Widest page in CSS px, to scale it into the printable width. */
  naturalW: number
  nonce?: string
  watermark?: ResolvedWatermark | null
  /** Watermark size relative to its on-screen size (page images are printed smaller than on screen). */
  watermarkScale?: number
  extraCss?: string
  /** Called once the frame is torn down (release object URLs here). */
  onClosed?: () => void
}

/** Write `content` into a hidden iframe, wait for its images, and print it. */
function printInFrame(input: FrameInput): void {
  const { content, naturalW } = input
  // Fit the widest page into the printable width (~A4 portrait minus margins).
  const fit = naturalW > 0 ? Math.min(1, 680 / naturalW) : 1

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
  const wmCss = input.watermark ? watermarkPrintCss(input.watermark, input.watermarkScale ?? 1) : ''
  cw.document.open()
  cw.document.write(
    `<!doctype html><html><head><meta charset="utf-8"><style${nonceAttr}>${styles}\n${PRINT_TABLE_CSS}\n${wmCss}\n${input.extraCss ?? ''}\n` +
      // `@page{margin:0}` makes the browser drop its default header/footer
      // (date, URL, page number); body padding restores readable margins.
      `@page{margin:0}html,body{margin:0}` +
      `body{padding:12mm;font-family:Arial,Helvetica,system-ui,sans-serif}` +
      // Print background colors/images (slides, highlights) — browsers omit
      // them by default.
      `*{-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important}` +
      // `zoom` (not transform) so layout reflows and page breaks stay correct.
      `.odv-print{zoom:${fit};position:relative}.odv-print .odv-pptx{display:block}` +
      `.odv-wm-wrap{position:relative}` +
      `.odv-print .pptx-preview-slide-wrapper{break-inside:avoid;page-break-inside:avoid}` +
      `</style></head><body><div class="odv-print">${content}</div></body></html>`,
  )
  cw.document.close()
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

/** CSS for the page images of {@link printWatermarkedPdf}: one per printed page, the overlay sized by the image. */
const PDF_IMAGE_PAGE_CSS =
  '.odv-print-pdfpage{position:relative;display:block;width:fit-content;max-width:100%;' +
  'break-after:page;page-break-after:always}' +
  '.odv-print-pdfpage:last-child{break-after:auto;page-break-after:auto}' +
  '.odv-print-pdfpage img{display:block;max-width:100%;height:auto}'

/**
 * Print a PDF with its watermark. The browser prints a PDF straight from the
 * file (see {@link printDocument}), which has no watermark, so every page is
 * rendered to a ~150 dpi image (one at a time, to bound memory), the watermark
 * overlay is laid over each, and the result is printed from the hidden frame
 * like any other DOM. Slower and larger than the direct print, and the printed
 * text is no longer selectable; used only when a watermark is set.
 */
async function printWatermarkedPdf(input: PrintInput): Promise<void> {
  const { watermark, renderPageImage, pageCount = 0, signal } = input
  const urls: string[] = []
  const release = (): void => urls.forEach((u) => URL.revokeObjectURL(u))
  try {
    const pages: string[] = []
    let widest = 0
    for (let n = 1; n <= pageCount; n++) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
      const { blob, width, height } = await renderPageImage!(n, { dpi: PRINT_DPI, signal })
      const url = URL.createObjectURL(blob)
      urls.push(url)
      widest = Math.max(widest, width)
      pages.push(
        `<div class="odv-print-pdfpage"><img src="${url}" width="${Math.round(width)}" height="${Math.round(height)}" alt="">` +
          `${WATERMARK_PRINT_HTML}</div>`,
      )
    }
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
    printInFrame({
      content: pages.join(''),
      naturalW: widest,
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
    // Never fall back to the unwatermarked file: that would silently defeat the watermark.
    input.onWarning?.({
      code: 'print/watermark-failed',
      message: `Could not render the PDF pages for a watermarked print: ${err instanceof Error ? err.message : String(err)}`,
    })
  }
}
