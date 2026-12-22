import { RenderError } from '../../types'
import { DEFAULT_MESSAGES, type RenderMessages } from '../../messages'

/**
 * Reading the structure of a TIFF without decompressing anything, and every safety limit that goes with it.
 * Nothing in here touches the DOM, so it runs on the page and inside the TIFF worker alike (see `host.ts`).
 *
 * utif2 is only used to *decompress* pixels. Its own IFD parser is not safe on hostile files (a tag
 * claiming 4 billion values never finishes), so the IFDs are read by `scanTiff()` below, which bounds
 * every count and offset and hands utif2 nothing but a whitelisted, validated tag set.
 */

/** Longest allowed page side, in pixels (the common canvas limit). */
const MAX_SIDE = 32767
/** Largest allowed page area. */
const MAX_PIXELS = 100_000_000
/** Largest raw (pre-RGBA) buffer a single page may need. */
const MAX_RAW_BYTES = 600_000_000
/** More pages than this are not shown (a warning is reported). */
export const MAX_PAGES = 5000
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

/** What the page needs to know about a page: plain data, so it can cross the worker boundary. */
export interface PageMeta {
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
  /** The same problem as data, to be shown in the viewer's (translatable) messages with {@link problemText}. */
  problem?: Problem
}

export interface PageInfo extends PageMeta {
  /** The tag bag utif2 decodes from (`t256`...). */
  ifd: Record<string, any>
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
    info.error = problemText(problem, DEFAULT_MESSAGES)
  }
  return info
}

/** Why a page cannot be shown, as data: it crosses the worker boundary and is worded by the page, so it can be translated. */
export type Problem =
  | { key: 'tiffUnsupportedCompression'; compression: number }
  | {
      key:
        | 'tiffUnsupportedSampleFormat'
        | 'tiffPlanar'
        | 'tiffTooLarge'
        | 'tiffNoData'
        | 'tiffInvalidTiles'
        | 'tiffOversizedTiles'
        | 'tiffMissingTiles'
        | 'tiffDataOutsideFile'
        | 'tiffPageFailed'
    }
  /** The decoder's own message (it is not translated). */
  | { key: 'text'; text: string }

/** The text of a {@link Problem} in the viewer's messages. */
export function problemText(p: Problem, m: RenderMessages): string {
  switch (p.key) {
    case 'text':
      return p.text
    case 'tiffUnsupportedCompression':
      return m.tiffUnsupportedCompression(p.compression)
    default:
      return m[p.key]
  }
}

/** Everything utif2's decoders would trip over; returns a message for pages we won't hand to it. */
function validateDecodable(ifd: Record<string, any>, w: number, h: number, fileLength: number): Problem | undefined {
  const compression = ifd.t259?.[0] ?? 1
  if (!SUPPORTED_COMPRESSION.has(compression)) return { key: 'tiffUnsupportedCompression', compression }
  const spp: number = ifd.t277?.[0] ?? 1
  const bps: number = ifd.t258?.[0] ?? 1
  if (!(spp >= 1 && spp <= 16) || !(bps >= 1 && bps <= 32)) return { key: 'tiffUnsupportedSampleFormat' }
  if (ifd.t284?.[0] === 2 && spp > 1) return { key: 'tiffPlanar' }
  const rowBytes = Math.ceil((w * bps * spp) / 8)
  if (rowBytes * h > MAX_RAW_BYTES) return { key: 'tiffTooLarge' }

  const tiled = ifd.t322 != null
  const offsets: number[] | undefined = tiled ? ifd.t324 : (ifd.t273 as number[] | undefined)
  if (!offsets || offsets.length === 0) return { key: 'tiffNoData' }
  const countsTag = tiled ? 't325' : 't279'
  const counts: number[] = Array.from((ifd[countsTag] as number[] | undefined) ?? [])

  if (tiled) {
    const tw: number = ifd.t322?.[0]
    const th: number = ifd.t323?.[0]
    if (!(tw >= 1 && th >= 1 && tw <= MAX_SIDE && th <= MAX_SIDE)) return { key: 'tiffInvalidTiles' }
    if (Math.ceil((tw * th * bps * spp) / 8) > MAX_RAW_BYTES / 2) return { key: 'tiffOversizedTiles' }
    if (offsets.length < Math.ceil(w / tw) * Math.ceil(h / th)) return { key: 'tiffMissingTiles' }
  } else {
    const rps: number = ifd.t278?.[0]
    if (rps != null && !(rps >= 1)) ifd.t278 = [h]
  }

  const fixed: number[] = []
  for (let i = 0; i < offsets.length; i++) {
    const o = offsets[i]!
    if (!(o >= 0) || o >= fileLength) return { key: 'tiffDataOutsideFile' }
    const c = counts[i]
    fixed.push(c != null && c >= 0 ? Math.min(c, fileLength - o) : fileLength - o)
  }
  ifd[countsTag] = fixed
  return undefined
}

