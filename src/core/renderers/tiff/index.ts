import type { Renderer, ThumbnailProvider } from '../../types'
import { escapeHtml } from '../../table/html'
import { DEFAULT_MESSAGES, resolveMessages } from '../../messages'
import { createEngine, abortError, type Engine } from './engine'
import { MAX_PAGES, problemText, type PageMeta, type Problem } from './scan'

export { scanTiff, type TiffScan } from './scan'

/**
 * Multi-page TIFF (and fax) viewer built on utif2.
 *
 * - One page box per full-resolution IFD, sized up front from the IFD header
 *   (so a 200-page fax scrolls and paginates immediately); the pixels are
 *   decoded into a <canvas> only while the page is near the viewport and freed
 *   when it scrolls away.
 * - The file is read and decompressed by the TIFF engine (`host.ts`) in a Web Worker, so a big page never
 *   freezes the page; when no worker can start the same engine runs on the page (`engine.ts`). The directory
 *   scan and every safety limit live in `scan.ts` and run inside the engine, so they hold in both places.
 */

/** A page that cannot be shown: `message` is English (warnings), `problem` the translatable text. */
class PageFailure extends Error {
  constructor(
    message: string,
    readonly problem: Problem,
  ) {
    super(message)
  }
}

/** Nearest scrollable ancestor, or null (the viewport) if none. */
function findScrollParent(el: HTMLElement): HTMLElement | null {
  let p = el.parentElement
  while (p) {
    const oy = getComputedStyle(p).overflowY
    if (oy === 'auto' || oy === 'scroll') return p
    p = p.parentElement
  }
  return null
}

const nextTick = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return c
}

/**
 * The 2D context a page is painted into. `willReadFrequently` keeps the canvas in plain memory: on Linux WebKit a big canvas
 * that is not, pays ~60 ms for the first `putImageData` after every turn of the event loop (measured: 546 bands, 27 s of the page
 * on a fast machine, longer than the 60 s the perf test waits on a CI runner), however thin the band; in memory it is ~0 ms.
 * The other engines paint at the same speed either way, and the canvas is only ever drawn from and shown afterwards.
 */
const paintContext = (c: HTMLCanvasElement) => c.getContext('2d', { willReadFrequently: true })

/** Release a canvas' pixel memory right away (it may linger until GC otherwise). */
function freeCanvas(c: HTMLCanvasElement): void {
  c.width = 0
  c.height = 0
}

/**
 * A 36-megapixel page is drawn in bands, so the page keeps painting while it arrives. A band is small, and the page is only
 * handed back once `SLICE_MS` of copying has gone by: what a copy costs differs a lot between engines, so the time spent is
 * limited, not the pixels (see `bandImage`).
 */
const BAND_PIXELS = 65_536
const SLICE_MS = 8

/** Draw decoded RGBA at the page's orientation, a band of rows at a time. Returns a canvas of the displayed size. */
async function paint(rgba: ArrayBuffer, info: PageMeta): Promise<HTMLCanvasElement> {
  const { width: w, height: h, orientation: o } = info
  const target = makeCanvas(info.displayWidth, info.displayHeight)
  const ctx = paintContext(target)
  if (!ctx || typeof ImageData === 'undefined') return target
  const band = Math.max(1, Math.ceil(BAND_PIXELS / w))
  /**
   * One band of rows, copied into a small ImageData that is reused for every band. Not one ImageData for the whole page with a
   * dirty rectangle per band: WebKit then handles the whole 144 MB on every call (~135 ms a call, however thin the band). Not an
   * ImageData viewing the big buffer at an offset either: a plain copy of a band is cheap and works the same in every engine.
   */
  const pixels = new Uint8ClampedArray(rgba)
  let scratch: ImageData | undefined
  const bandImage = (y: number, rows: number): ImageData => {
    const img = scratch && scratch.height === rows ? scratch : ctx.createImageData(w, rows)
    if (rows === band) scratch = img
    img.data.set(pixels.subarray(y * w * 4, (y + rows) * w * 4))
    return img
  }
  /** Runs `step(y, rows)` over every band of the page, letting the page run once a slice's time is used up (not after the last band). */
  const bands = async (step: (y: number, rows: number) => void): Promise<void> => {
    let sliceStart = performance.now()
    for (let y = 0; y < h; y += band) {
      if (y > 0 && performance.now() - sliceStart >= SLICE_MS) {
        await nextTick()
        sliceStart = performance.now()
      }
      step(y, Math.min(band, h - y))
    }
  }
  if (o === 1) {
    await bands((y, rows) => ctx.putImageData(bandImage(y, rows), 0, y))
    return target
  }
  const src = makeCanvas(w, h)
  const sctx = paintContext(src)
  await bands((y, rows) => sctx?.putImageData(bandImage(y, rows), 0, y))
  // EXIF orientation as a transform of the source.
  const t: Record<number, [number, number, number, number, number, number]> = {
    2: [-1, 0, 0, 1, w, 0],
    3: [-1, 0, 0, -1, w, h],
    4: [1, 0, 0, -1, 0, h],
    5: [0, 1, 1, 0, 0, 0],
    6: [0, 1, -1, 0, h, 0],
    7: [0, -1, -1, 0, h, w],
    8: [0, -1, 1, 0, 0, w],
  }
  const m = t[o]
  if (m) ctx.setTransform(...m)
  await bands((y, rows) => ctx.drawImage(src, 0, y, w, rows, 0, y, w, rows))
  freeCanvas(src)
  return target
}

export const render: Renderer = async ({ container, bytes, signal, warn, options }) => {
  const messages = resolveMessages(options.messages)
  // The engine (a worker, or the page itself when none can start) scans the file with every safety limit, then decodes pages on request.
  const enginePromise = createEngine({ worker: options.tiff?.worker, workerSrc: options.tiff?.workerSrc, signal, warn })
  let engine: Engine
  let scan
  try {
    engine = await enginePromise
    scan = await engine.open(bytes) // a worker gets its own copy of the file; the page's engine reads `bytes` in place
    if (signal?.aborted) throw abortError()
  } catch (e) {
    void enginePromise.then((en) => en.dispose(), () => undefined) // a refused or unreadable file must not leave a worker behind
    throw e
  }

  if (scan.chainBroken) warn({ code: 'tiff/truncated', message: 'The TIFF page list is damaged; only the readable pages are shown.' })
  if (scan.tooMany) warn({ code: 'tiff/page-limit', message: `Only the first ${MAX_PAGES} TIFF pages are shown.` })

  const wrapper = document.createElement('div')
  wrapper.className = 'odv-tiff'
  wrapper.style.display = 'flex'
  wrapper.style.flexDirection = 'column'
  wrapper.style.alignItems = 'safe center' // keep a zoomed page's left edge scrollable
  wrapper.style.gap = '12px'
  wrapper.style.padding = '12px'
  container.appendChild(wrapper)

  interface State {
    info: PageMeta
    el: HTMLElement
    canvas?: HTMLCanvasElement
    /** The decode of this page that is queued or under way: asked for again (scrolled out and back in), it is reused, not started twice. */
    job?: Promise<void>
    failed?: string
  }
  const states: State[] = []
  const pages: HTMLElement[] = []
  const visible = new Set<number>()
  const listeners = new Set<(page: number) => void>()
  let destroyed = false

  scan.pages.forEach((info, i) => {
    const el = document.createElement('div')
    el.className = 'odv-tiff-page'
    el.style.position = 'relative'
    el.style.flex = '0 0 auto'
    el.style.boxSizing = 'border-box'
    el.style.width = `${info.displayWidth}px`
    // Fit the container by default; the viewer lifts it while paginating so zoomed pages can scroll.
    el.style.maxWidth = 'var(--odv-page-max-width, 100%)'
    el.style.aspectRatio = String(+info.aspect.toFixed(6))
    el.style.background = 'var(--odv-page-bg, #fff)'
    el.style.boxShadow = 'var(--odv-page-shadow, 0 1px 4px rgba(0,0,0,0.18))'
    el.setAttribute('role', 'region')
    el.setAttribute('aria-label', messages.pageLabel(i + 1))
    el.dataset.odvPage = String(i + 1)
    wrapper.appendChild(el)
    pages.push(el)
    states.push({ info, el })
  })

  // One decode at a time: the engine decodes a page in one go, so queueing keeps a stale request from piling up behind a slow page
  // (a page that scrolls away while it waits is dropped when its turn comes) and, on the page itself, keeps the UI responsive between pages.
  let chain: Promise<unknown> = Promise.resolve()
  function enqueue<T>(job: () => T | Promise<T>): Promise<T> {
    const run = chain.then(nextTick).then(job)
    chain = run.catch(() => undefined)
    return run
  }

  /** Decompress one page (in the worker) and paint it. Throws {@link PageFailure} on a damaged page. */
  async function decodePage(i: number): Promise<HTMLCanvasElement> {
    const info = states[i]!.info
    if (info.error) throw new PageFailure(info.error, info.problem!)
    const res = await engine.decode(i)
    if (!res.ok) throw new PageFailure(res.reason, res.problem)
    try {
      return await paint(res.rgba, info)
    } finally {
      // The canvas holds its own copy of the pixels now. Where the browser can (ArrayBuffer.prototype.transfer), give the
      // decoded buffer back at once instead of when the garbage collector gets to it: it is w * h * 4 bytes, 144 MB for 36 megapixels.
      ;(res.rgba as ArrayBuffer & { transfer?: (length: number) => ArrayBuffer }).transfer?.(0)
    }
  }

  /** `reason` is the English text for the warning; `shown` is what the page displays. */
  function showFailure(st: State, reason: string, shown: string): void {
    st.failed = reason
    const note = document.createElement('div')
    note.className = 'odv-tiff-error'
    note.textContent = shown
    note.style.cssText =
      'position:absolute;inset:0;display:flex;align-items:center;justify-content:center;text-align:center;padding:16px;' +
      'font:13px/1.4 system-ui,sans-serif;color:var(--odv-fg-muted,#57606a)'
    st.el.replaceChildren(note)
    warn({ code: 'tiff/page-failed', message: reason, details: { page: states.indexOf(st) + 1 } })
  }

  function attachCanvas(st: State, canvas: HTMLCanvasElement): void {
    canvas.style.cssText = 'display:block;position:absolute;inset:0;width:100%;height:100%'
    canvas.setAttribute('role', 'img')
    canvas.setAttribute('aria-label', messages.tiffPageImage(states.indexOf(st) + 1))
    st.canvas = canvas
    st.el.replaceChildren(canvas)
  }

  /**
   * Decode page `i` and show it, if it is still wanted when its turn comes and when the pixels arrive. A second request for a page
   * whose decode is queued or under way (it scrolled out and back in) joins that decode instead of queueing another.
   */
  function renderPage(i: number): Promise<void> {
    const st = states[i]!
    if (st.canvas || st.failed || destroyed) return st.job ?? Promise.resolve()
    if (st.job) return st.job
    const job: Promise<void> = enqueue(async () => {
      if (destroyed || !visible.has(i)) return
      try {
        const canvas = await decodePage(i)
        if (destroyed || !visible.has(i)) return freeCanvas(canvas) // scrolled away while it decoded (and not back yet)
        attachCanvas(st, canvas)
      } catch (err) {
        if (destroyed || !visible.has(i)) return // the engine was stopped, or the page left the viewport: it is asked for again if it returns
        if (err instanceof PageFailure) showFailure(st, err.message, problemText(err.problem, messages))
        else if (err instanceof Error && err.message) showFailure(st, err.message, err.message) // the decoder's own text
        else showFailure(st, DEFAULT_MESSAGES.tiffPageFailed, messages.tiffPageFailed)
        return
      }
      for (const l of [...listeners]) l(i + 1)
    }).finally(() => {
      if (st.job === job) st.job = undefined
    })
    st.job = job
    return job
  }

  function discardPage(i: number): void {
    const st = states[i]!
    if (st.canvas) {
      freeCanvas(st.canvas)
      st.canvas = undefined
      st.el.replaceChildren()
    }
  }

  let io: IntersectionObserver | undefined
  if (typeof IntersectionObserver === 'function') {
    io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const i = Number((e.target as HTMLElement).dataset.odvPage) - 1
          if (e.isIntersecting) {
            visible.add(i)
            void renderPage(i)
          } else {
            visible.delete(i)
            discardPage(i)
          }
        }
      },
      { root: findScrollParent(wrapper), rootMargin: '200% 0px' },
    )
    states.forEach((st) => io!.observe(st.el))
  } else {
    // No IntersectionObserver (very old / SSR): show the first page only rather than decode everything.
    visible.add(0)
    await renderPage(0)
  }

  // --- thumbnails ---------------------------------------------------------------

  const thumbCache = new Map<string, HTMLCanvasElement>()
  /** PNG data URLs of printed pages (see `preparePrint`): kept from `preparePrint()` until `getPrintHtml()` has used them. */
  const printed = new Map<number, string>()
  let preparing: Promise<void> | undefined
  async function prepare(): Promise<void> {
    for (let i = 0; i < states.length && !destroyed; i++) {
      const st = states[i]!
      if (st.info.error) continue
      if (printed.has(i)) continue
      if (st.canvas && st.canvas.width > 0) {
        printed.set(i, st.canvas.toDataURL('image/png'))
        continue
      }
      try {
        await enqueue(async () => {
          if (destroyed || printed.has(i)) return // checked in the queue, where nothing else can add it in between
          const c = await decodePage(i)
          printed.set(i, c.toDataURL('image/png'))
          freeCanvas(c)
        })
      } catch {
        // a page that cannot be decoded is printed as a note
      }
    }
  }
  const thumbnails: ThumbnailProvider = {
    count: states.length,
    async render(index, { width, signal: s }) {
      const st = states[index]
      if (!st) throw new RangeError(`No TIFF page ${index}`)
      const dpr = Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, 2)
      const w = Math.max(1, Math.floor(width * dpr))
      const h = Math.max(1, Math.round(w / st.info.aspect))
      const key = `${index}:${w}`
      let src = thumbCache.get(key)
      if (!src) {
        src = await enqueue(async () => {
          if (s?.aborted) throw new DOMException('Aborted', 'AbortError')
          const out = makeCanvas(w, h)
          const octx = out.getContext('2d')
          if (octx && !st.info.error) {
            const full = st.canvas ?? (await decodePage(index))
            octx.imageSmoothingQuality = 'high'
            if (full.width > 0) octx.drawImage(full, 0, 0, w, h)
            if (full !== st.canvas) freeCanvas(full)
          }
          return out
        })
        thumbCache.set(key, src)
        while (thumbCache.size > 40) {
          const oldest = thumbCache.keys().next().value as string
          freeCanvas(thumbCache.get(oldest)!)
          thumbCache.delete(oldest)
        }
      }
      const el = document.createElement('div')
      el.style.width = `${width}px`
      const copy = makeCanvas(src.width, src.height)
      copy.style.cssText = 'display:block;width:100%;height:auto'
      copy.getContext('2d')?.drawImage(src, 0, 0)
      el.appendChild(copy)
      return el
    },
    destroy() {
      for (const c of thumbCache.values()) freeCanvas(c)
      thumbCache.clear()
    },
  }

  return {
    type: 'tiff',
    meta: { type: 'tiff', pageCount: states.length },
    pages,
    thumbnails,
    onPageRendered(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    /**
     * Decodes (in the worker) every page that is not on screen and keeps it as a PNG, one page at a time and released again right
     * away so memory stays flat. {@link getPrintHtml} is synchronous, so the viewer awaits this first. Calls that overlap share
     * one run. The PNGs are let go once `getPrintHtml()` has built the markup, so each print awaits this again.
     */
    preparePrint() {
      return (preparing ??= prepare().finally(() => {
        preparing = undefined
      }))
    },
    /** Every page as an <img>. Pages not on screen are the ones {@link preparePrint} decoded; without it they print as a note. */
    getPrintHtml() {
      const parts: string[] = []
      states.forEach((st, i) => {
        let url: string
        try {
          url = st.canvas && st.canvas.width > 0 ? st.canvas.toDataURL('image/png') : (printed.get(i) ?? '')
        } catch {
          url = ''
        }
        const ratio = +st.info.aspect.toFixed(6)
        const pageBreak = i < states.length - 1 ? 'break-after:page;page-break-after:always;' : ''
        const box = `width:${st.info.displayWidth}px;max-width:100%;aspect-ratio:${ratio};${pageBreak}margin:0 auto`
        parts.push(
          url.startsWith('data:image/png')
            ? `<img class="odv-tiff-print" alt="${escapeHtml(messages.pageLabel(i + 1))}" src="${url}" style="display:block;${box}">`
            : `<p>${escapeHtml(messages.tiffPrintFailed(i + 1))}</p>`,
        )
      })
      // Every page is in the markup now: do not keep a second copy of them for the life of the viewer. (After this task, so
      // that overlapping print() calls, which all read the same prepared pages in one go, each get them.)
      setTimeout(() => {
        if (!preparing) printed.clear()
      })
      return parts.join('')
    },
    destroy() {
      destroyed = true
      io?.disconnect()
      listeners.clear()
      states.forEach((st) => {
        if (st.canvas) freeCanvas(st.canvas)
        st.canvas = undefined
      })
      thumbnails.destroy?.()
      printed.clear()
      engine.dispose() // stops the worker, and whatever it was decoding
      container.replaceChildren()
    },
  }
}
