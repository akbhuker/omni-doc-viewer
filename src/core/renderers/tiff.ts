import { RenderError, type Renderer, type ThumbnailProvider } from '../types'
import { escapeHtml } from '../table/html'
import { DEFAULT_MESSAGES, resolveMessages, type RenderMessages } from '../messages'

/**
 * Multi-page TIFF (and fax) viewer built on utif2.
 *
 * - One page box per full-resolution IFD, sized up front from the IFD header
 *   (so a 200-page fax scrolls and paginates immediately); the pixels are
 *   decoded into a <canvas> only while the page is near the viewport and freed
 *   when it scrolls away.
 * - utif2 is only used to *decompress* pixels. Its own IFD parser is not safe
 *   on hostile files (a tag claiming 4 billion values never finishes), so the
 *   IFDs are read by `scanTiff()` below, which bounds every count and offset
 *   and hands utif2 nothing but a whitelisted, validated tag set.
 */

/** Longest allowed page side, in pixels (the common canvas limit). */
const MAX_SIDE = 32767
/** Largest allowed page area. */
const MAX_PIXELS = 100_000_000
/** Largest raw (pre-RGBA) buffer a single page may need. */
const MAX_RAW_BYTES = 600_000_000
/** More pages than this are not shown (a warning is reported). */
const MAX_PAGES = 5000
/** Directories visited per file, of any kind (pages, reduced-resolution copies, non-image IFDs). */
const MAX_IFDS = 10_000
/** Total bytes of tag values read across ALL directories (the per-tag cap alone can be paid once per IFD). */
const MAX_TOTAL_VALUE_BYTES = 32_000_000
/** Out-of-line value ranges at least this big must not overlap anything already read. */
const OVERLAP_CHECK_BYTES = 1024
/** Compression schemes utif2 can decode. */
const SUPPORTED_COMPRESSION = new Set([1, 2, 3, 4, 5, 7, 8, 32773, 32809, 32946])

const TYPE_SIZE = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8, 4]

/** Tags handed to utif2 (everything its pixel decoders read for the supported compressions). */
const KEPT_TAGS = new Set([
  254, 255, 256, 257, 258, 259, 262, 266, 273, 274, 277, 278, 279, 282, 283, 284, 292, 296, 317, 320, 322, 323, 324,
  325, 338, 339, 347,
])
/** Tags that may legitimately hold many values; every other kept tag is cut to 16. */
const ARRAY_TAGS = new Set([273, 279, 320, 324, 325, 347])

type NumArr = number[] | number[][] | Uint8Array

interface PageInfo {
  /** The tag bag utif2 decodes from (`t256`...). */
  ifd: Record<string, any>
  width: number
  height: number
  /** EXIF orientation 1..8. */
  orientation: number
  /** Width / height of the page as displayed (orientation and non-square pixels applied). */
  aspect: number
  /** Displayed pixel size (orientation applied). */
  displayWidth: number
  displayHeight: number
  /** Set when this page can't be decoded (it still gets a box with the message). English; for warnings and tests. */
  error?: string
  /** The same problem as displayable (translatable) text. */
  problem?: Problem
}

export interface TiffScan {
  pages: PageInfo[]
  /** Reduced-resolution IFDs that were left out. */
  skipped: number
  /** The IFD chain stopped early (truncated or looping). */
  chainBroken: boolean
  /** More pages than {@link MAX_PAGES}, or the chain hit {@link MAX_IFDS}. */
  tooMany: boolean
  /** Directories visited. */
  ifdsVisited: number
}

function bad(message: string, details?: unknown): RenderError {
  return new RenderError(message, 'TIFF_INVALID', 'tiff', details)
}

/**
 * Read the IFD chain of a classic TIFF without decompressing anything.
 * @throws RenderError `TIFF_INVALID` for files that aren't TIFFs, are
 *   truncated before the first page, or declare absurd dimensions.
 */
export function scanTiff(bytes: Uint8Array): TiffScan {
  const len = bytes.length
  if (len < 8) throw bad('This file is too small to be a TIFF image.')
  const le = bytes[0] === 0x49 && bytes[1] === 0x49
  const be = bytes[0] === 0x4d && bytes[1] === 0x4d
  if (!le && !be) throw bad('This file is not a TIFF image.')
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const magic = dv.getUint16(2, le)
  if (magic === 43) throw bad('BigTIFF files are not supported.')
  if (magic !== 42) throw bad('This file is not a TIFF image.')

  const u16 = (o: number) => dv.getUint16(o, le)
  const u32 = (o: number) => dv.getUint32(o, le)

  function readValues(type: number, count: number, at: number): NumArr | undefined {
    switch (type) {
      case 1:
      case 6:
      case 7:
        return bytes.subarray(at, at + count)
      case 3: {
        const out = new Array<number>(count)
        for (let k = 0; k < count; k++) out[k] = u16(at + 2 * k)
        return out
      }
      case 8: {
        const out = new Array<number>(count)
        for (let k = 0; k < count; k++) out[k] = dv.getInt16(at + 2 * k, le)
        return out
      }
      case 4:
      case 13: {
        const out = new Array<number>(count)
        for (let k = 0; k < count; k++) out[k] = u32(at + 4 * k)
        return out
      }
      case 9: {
        const out = new Array<number>(count)
        for (let k = 0; k < count; k++) out[k] = dv.getInt32(at + 4 * k, le)
        return out
      }
      case 5: {
        const out = new Array<number[]>(count)
        for (let k = 0; k < count; k++) out[k] = [u32(at + 8 * k), u32(at + 8 * k + 4)]
        return out
      }
      default:
        return undefined
    }
  }

  const pages: PageInfo[] = []
  const seen = new Set<number>()
  let skipped = 0
  let chainBroken = false
  let tooMany = false
  const allPages: PageInfo[] = []
  const reduced = new Set<PageInfo>()
  let valueBytes = 0
  let visited = 0

  // Byte ranges already read (IFD tables and large values), sorted by start, to refuse files that read the same bytes twice.
  const claimed: Array<[number, number]> = []
  function claim(start: number, end: number): boolean {
    let lo = 0
    let hi = claimed.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (claimed[mid]![0] < start) lo = mid + 1
      else hi = mid
    }
    if (lo > 0 && claimed[lo - 1]![1] > start) return false
    if (lo < claimed.length && claimed[lo]![0] < end) return false
    claimed.splice(lo, 0, [start, end])
    return true
  }

  let off = u32(4)
  let first = true
  while (off !== 0) {
    if (seen.has(off) || off < 8 || off + 2 > len) {
      if (first) throw bad('The TIFF image directory is missing or damaged.')
      chainBroken = true
      break
    }
    seen.add(off)
    visited++
    const count = u16(off)
    const tableEnd = off + 2 + count * 12
    if (tableEnd + 4 > len) {
      if (first) throw bad('The TIFF image directory is truncated.')
      chainBroken = true
      break
    }
    if (!claim(off, tableEnd + 4)) throw bad('The TIFF image directories overlap, so the file is damaged.')
    const ifd: Record<string, any> = {}
    for (let e = 0; e < count; e++) {
      const eo = off + 2 + e * 12
      const tag = u16(eo)
      if (!KEPT_TAGS.has(tag)) continue
      const type = u16(eo + 2)
      let n = u32(eo + 4)
      const size = TYPE_SIZE[type]
      if (!size || n === 0) continue
      if (!ARRAY_TAGS.has(tag)) n = Math.min(n, 16)
      const total = size * n
      const at = total <= 4 ? eo + 8 : u32(eo + 8)
      if (at + total > len) continue // value outside the file: ignore this tag
      if (n > 4_000_000) continue
      if (total > OVERLAP_CHECK_BYTES && !claim(at, at + total)) throw bad('The TIFF image data tables overlap, so the file is damaged.')
      valueBytes += total
      if (valueBytes > MAX_TOTAL_VALUE_BYTES) throw bad('This TIFF file declares more tag data than any real image needs.')
      const values = readValues(type, n, at)
      if (values) ifd['t' + tag] = values
    }
    const next = u32(tableEnd)
    const page = pageFromIfd(ifd, len)
    if (page) {
      allPages.push(page)
      const subfile = (ifd.t254?.[0] as number | undefined) ?? 0
      const oldSubfile = (ifd.t255?.[0] as number | undefined) ?? 0
      if ((subfile & 1) === 1 || oldSubfile === 2) reduced.add(page)
    }
    first = false
    off = next
    if (off !== 0 && visited >= MAX_IFDS) {
      tooMany = true
      break
    }
  }

  for (const p of allPages) {
    if (reduced.has(p)) skipped++
    else pages.push(p)
  }
  // A file made only of reduced-resolution images: show them rather than nothing.
  const shown = pages.length > 0 ? pages : allPages
  if (shown === allPages) skipped = 0
  if (shown.length === 0) throw bad('This TIFF image has no readable pages.')
  if (shown.length > MAX_PAGES) {
    tooMany = true
    shown.length = MAX_PAGES
  }
  return { pages: shown, skipped, chainBroken, tooMany, ifdsVisited: visited }
}

function pageFromIfd(ifd: Record<string, any>, fileLength: number): PageInfo | undefined {
  const width = ifd.t256?.[0]
  const height = ifd.t257?.[0]
  if (typeof width !== 'number' || typeof height !== 'number') return undefined // not an image IFD
  if (!(width >= 1) || !(height >= 1)) return undefined

  if (width > MAX_SIDE || height > MAX_SIDE || width * height > MAX_PIXELS) {
    throw bad(`This TIFF page is too large to display (${width} × ${height} pixels).`, { width, height })
  }

  const orientationRaw = ifd.t274?.[0]
  const orientation = typeof orientationRaw === 'number' && orientationRaw >= 1 && orientationRaw <= 8 ? orientationRaw : 1
  const swap = orientation >= 5
  const displayWidth = swap ? height : width
  const displayHeight = swap ? width : height

  // Non-square pixels (fax: 204 x 98 dpi): physical width = w / xres, height = h / yres.
  let aspect = displayWidth / displayHeight
  const rat = (v: unknown): number | undefined => {
    const r = Array.isArray(v) ? (v[0] as number[] | undefined) : undefined
    return r && r[1] ? r[0]! / r[1]! : undefined
  }
  let xres = rat(ifd.t282)
  let yres = rat(ifd.t283)
  if (xres && yres && xres > 0 && yres > 0) {
    if (swap) [xres, yres] = [yres, xres]
    const pixelRatio = xres / yres // > 1: pixels are narrower than tall
    if (Math.abs(pixelRatio - 1) > 0.02 && pixelRatio > 1 / 8 && pixelRatio < 8) aspect = (displayWidth * yres) / (displayHeight * xres)
  }

  const info: PageInfo = { ifd, width, height, orientation, aspect, displayWidth, displayHeight }
  const problem = validateDecodable(ifd, width, height, fileLength)
  if (problem) {
    info.problem = problem
    info.error = problem(DEFAULT_MESSAGES)
  }
  return info
}

/** A user-facing explanation, rendered with the viewer's messages (so it can be translated). */
type Problem = (m: RenderMessages) => string

/** A page that cannot be shown: `message` is English (warnings), `shown` the translatable text. */
class PageFailure extends Error {
  constructor(
    message: string,
    readonly shown: Problem,
  ) {
    super(message)
  }
}

/** Everything utif2's decoders would trip over; returns a message for pages we won't hand to it. */
function validateDecodable(ifd: Record<string, any>, w: number, h: number, fileLength: number): Problem | undefined {
  const compression = ifd.t259?.[0] ?? 1
  if (!SUPPORTED_COMPRESSION.has(compression)) return (m) => m.tiffUnsupportedCompression(compression)
  const spp: number = ifd.t277?.[0] ?? 1
  const bps: number = ifd.t258?.[0] ?? 1
  if (!(spp >= 1 && spp <= 16) || !(bps >= 1 && bps <= 32)) return (m) => m.tiffUnsupportedSampleFormat
  if (ifd.t284?.[0] === 2 && spp > 1) return (m) => m.tiffPlanar
  const rowBytes = Math.ceil((w * bps * spp) / 8)
  if (rowBytes * h > MAX_RAW_BYTES) return (m) => m.tiffTooLarge

  const tiled = ifd.t322 != null
  const offsets: number[] | undefined = tiled ? ifd.t324 : (ifd.t273 as number[] | undefined)
  if (!offsets || offsets.length === 0) return (m) => m.tiffNoData
  const countsTag = tiled ? 't325' : 't279'
  const counts: number[] = Array.from((ifd[countsTag] as number[] | undefined) ?? [])

  if (tiled) {
    const tw: number = ifd.t322?.[0]
    const th: number = ifd.t323?.[0]
    if (!(tw >= 1 && th >= 1 && tw <= MAX_SIDE && th <= MAX_SIDE)) return (m) => m.tiffInvalidTiles
    if (Math.ceil((tw * th * bps * spp) / 8) > MAX_RAW_BYTES / 2) return (m) => m.tiffOversizedTiles
    if (offsets.length < Math.ceil(w / tw) * Math.ceil(h / th)) return (m) => m.tiffMissingTiles
  } else {
    const rps: number = ifd.t278?.[0]
    if (rps != null && !(rps >= 1)) ifd.t278 = [h]
  }

  const fixed: number[] = []
  for (let i = 0; i < offsets.length; i++) {
    const o = offsets[i]!
    if (!(o >= 0) || o >= fileLength) return (m) => m.tiffDataOutsideFile
    const c = counts[i]
    fixed.push(c != null && c >= 0 ? Math.min(c, fileLength - o) : fileLength - o)
  }
  ifd[countsTag] = fixed
  return undefined
}

// --- utif2 ------------------------------------------------------------------------

interface UtifApi {
  decodeImage(buffer: ArrayBuffer, ifd: Record<string, any>): void
  toRGBA8(ifd: Record<string, any>): Uint8Array
}

async function loadUtif(): Promise<UtifApi> {
  const mod: any = await import('utif2')
  return (mod.default ?? mod) as UtifApi
}

function exactBuffer(bytes: Uint8Array): ArrayBuffer {
  const b = bytes.buffer as ArrayBuffer
  return bytes.byteOffset === 0 && bytes.byteLength === b.byteLength ? b : (bytes.slice().buffer as ArrayBuffer)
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

/** Release a canvas' pixel memory right away (it may linger until GC otherwise). */
function freeCanvas(c: HTMLCanvasElement): void {
  c.width = 0
  c.height = 0
}

/** Draw decoded RGBA at the page's orientation. Returns a canvas of the displayed size. */
function paint(rgba: Uint8Array, info: PageInfo): HTMLCanvasElement {
  const { width: w, height: h, orientation: o } = info
  const target = makeCanvas(info.displayWidth, info.displayHeight)
  const ctx = target.getContext('2d')
  if (!ctx || typeof ImageData === 'undefined') return target
  const image = new ImageData(new Uint8ClampedArray(rgba.buffer as ArrayBuffer, rgba.byteOffset, w * h * 4), w, h)
  if (o === 1) {
    ctx.putImageData(image, 0, 0)
    return target
  }
  const src = makeCanvas(w, h)
  src.getContext('2d')?.putImageData(image, 0, 0)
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
  ctx.drawImage(src, 0, 0)
  freeCanvas(src)
  return target
}

export const render: Renderer = async ({ container, bytes, signal, warn, options }) => {
  const messages = resolveMessages(options.messages)
  const scan = scanTiff(bytes)
  const UTIF = await loadUtif()
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
  const buffer = exactBuffer(bytes)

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
    info: PageInfo
    el: HTMLElement
    canvas?: HTMLCanvasElement
    rendering: boolean
    /** Bumped when a queued decode becomes stale. */
    generation: number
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
    states.push({ info, el, rendering: false, generation: 0 })
  })

  // One decode at a time: UTIF is synchronous, so queueing keeps the UI responsive between pages.
  let chain: Promise<unknown> = Promise.resolve()
  function enqueue<T>(job: () => T | Promise<T>): Promise<T> {
    const run = chain.then(nextTick).then(job)
    chain = run.catch(() => undefined)
    return run
  }

  /** Decompress one page and paint it. Throws on a damaged page. */
  function decodePage(info: PageInfo): HTMLCanvasElement {
    if (info.error) throw new PageFailure(info.error, info.problem!)
    const ifd = info.ifd
    try {
      UTIF.decodeImage(buffer, ifd)
      if (!ifd.data) throw new PageFailure(DEFAULT_MESSAGES.tiffPageFailed, (m) => m.tiffPageFailed)
      const rgba = UTIF.toRGBA8(ifd)
      if (rgba.length < info.width * info.height * 4) throw new PageFailure(DEFAULT_MESSAGES.tiffPageFailed, (m) => m.tiffPageFailed)
      return paint(rgba, info)
    } finally {
      // utif2 caches the decoded pixels on the IFD; drop them so memory stays bounded and a re-show decodes again.
      delete ifd.data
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

  async function renderPage(i: number): Promise<void> {
    const st = states[i]!
    if (st.canvas || st.rendering || st.failed || destroyed) return
    st.rendering = true
    const gen = ++st.generation
    try {
      await enqueue(() => {
        if (destroyed || gen !== st.generation || !visible.has(i)) return
        try {
          attachCanvas(st, decodePage(st.info))
        } catch (err) {
          if (err instanceof PageFailure) showFailure(st, err.message, err.shown(messages))
          else if (err instanceof Error && err.message) showFailure(st, err.message, err.message) // the decoder's own text
          else showFailure(st, DEFAULT_MESSAGES.tiffPageFailed, messages.tiffPageFailed)
          return
        }
        for (const l of [...listeners]) l(i + 1)
      })
    } finally {
      if (gen === st.generation) st.rendering = false
    }
  }

  function discardPage(i: number): void {
    const st = states[i]!
    st.generation++
    st.rendering = false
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
        src = await enqueue(() => {
          if (s?.aborted) throw new DOMException('Aborted', 'AbortError')
          const out = makeCanvas(w, h)
          const octx = out.getContext('2d')
          if (octx && !st.info.error) {
            const full = st.canvas ?? decodePage(st.info)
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
    /** Every page as an <img>, decoded one after another (and released again) so memory stays flat. */
    getPrintHtml() {
      const parts: string[] = []
      states.forEach((st, i) => {
        let url = ''
        try {
          if (st.canvas) url = st.canvas.toDataURL('image/png')
          else if (!st.info.error) {
            const c = decodePage(st.info)
            url = c.toDataURL('image/png')
            freeCanvas(c)
          }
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
      return parts.join('')
    },
    destroy() {
      destroyed = true
      io?.disconnect()
      listeners.clear()
      states.forEach((st) => {
        st.generation++
        if (st.canvas) freeCanvas(st.canvas)
        st.canvas = undefined
      })
      thumbnails.destroy?.()
      container.replaceChildren()
    },
  }
}
