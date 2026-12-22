import type {
  Annotation,
  AnnotationPatch,
  AnnotationRect,
  AnnotationType,
  NewAnnotation,
} from './types'

/** Bounds for everything read from a host application or a stored file. */
export const ANNOTATION_LIMITS = {
  /** Annotations per document. */
  maxAnnotations: 5000,
  /** Rectangles per annotation. */
  maxRects: 500,
  /** Rectangles in the whole document (every one is a DOM element on its page). */
  maxTotalRects: 20_000,
  maxComment: 5000,
  maxQuote: 2000,
  maxAuthor: 200,
  maxId: 128,
  /** Largest absolute coordinate, in points (a PDF page is at most about 14 400 pt wide). */
  maxCoord: 100_000,
  maxPage: 1_000_000,
} as const

export const DEFAULT_ANNOTATION_COLOR = '#4ade80'

const HEX_COLOR = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i

export type Rotation = 0 | 90 | 180 | 270

/** The unrotated page size in points. */
export interface PageSize {
  width: number
  height: number
}

export type ParseResult = { ok: true; value: Annotation } | { ok: false; reason: string }

export interface ParseContext {
  /** Number of pages, when known: a page beyond it is refused. */
  pageCount?: number
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

export function isValidColor(v: unknown): v is string {
  return typeof v === 'string' && HEX_COLOR.test(v)
}

/** Check one rectangle; returns a fresh object with only the four numbers. */
function parseRect(v: unknown, type: AnnotationType): AnnotationRect | string {
  if (!isRecord(v)) return 'a rect is not an object'
  const { x, y, w, h } = v
  const max = ANNOTATION_LIMITS.maxCoord
  for (const n of [x, y, w, h]) {
    if (!isFiniteNumber(n) || Math.abs(n) > max) return 'a rect has a coordinate that is not a finite number in range'
  }
  const rect = { x: x as number, y: y as number, w: w as number, h: h as number }
  if (rect.w < 0 || rect.h < 0) return 'a rect has a negative size'
  if (type === 'highlight' && (rect.w === 0 || rect.h === 0)) return 'a highlight rect has no area'
  return rect
}

/**
 * Validate one annotation from untrusted input (a stored list, an API call). Only the known fields are
 * copied (never the input object itself), every string is bounded, every number must be finite.
 */
export function parseAnnotation(input: unknown, ctx: ParseContext = {}): ParseResult {
  const L = ANNOTATION_LIMITS
  if (!isRecord(input)) return { ok: false, reason: 'not an object' }
  const { id, type, page, rects, color, comment, quote, author, createdAt, updatedAt } = input
  if (typeof id !== 'string' || id.length === 0 || id.length > L.maxId) return { ok: false, reason: 'id must be a string of 1 to 128 characters' }
  if (type !== 'highlight' && type !== 'note') return { ok: false, reason: 'type must be "highlight" or "note"' }
  if (!Number.isInteger(page) || (page as number) < 1 || (page as number) > L.maxPage) return { ok: false, reason: 'page must be an integer from 1' }
  if (ctx.pageCount !== undefined && (page as number) > ctx.pageCount) return { ok: false, reason: 'page is beyond the last page' }
  if (!Array.isArray(rects) || rects.length === 0 || rects.length > L.maxRects) return { ok: false, reason: 'rects must be an array of 1 to 500 rects' }
  if (type === 'note' && rects.length !== 1) return { ok: false, reason: 'a note has exactly one rect' }
  const parsedRects: AnnotationRect[] = []
  for (const r of rects) {
    const p = parseRect(r, type)
    if (typeof p === 'string') return { ok: false, reason: p }
    parsedRects.push(p)
  }
  if (color !== undefined && !isValidColor(color)) return { ok: false, reason: 'color must be a hex colour such as "#ffeb3b"' }
  for (const [name, v, max] of [
    ['comment', comment, L.maxComment],
    ['quote', quote, L.maxQuote],
    ['author', author, L.maxAuthor],
  ] as const) {
    if (v !== undefined && (typeof v !== 'string' || v.length > max)) return { ok: false, reason: `${name} must be a string of at most ${max} characters` }
  }
  for (const [name, v] of [['createdAt', createdAt], ['updatedAt', updatedAt]] as const) {
    if (v !== undefined && (!isFiniteNumber(v) || v < 0)) return { ok: false, reason: `${name} must be a non-negative number (ms since the epoch)` }
  }
  const created = (createdAt as number | undefined) ?? (updatedAt as number | undefined) ?? 0
  const value: Annotation = {
    id,
    type,
    page: page as number,
    rects: parsedRects,
    color: (color as string | undefined) ?? DEFAULT_ANNOTATION_COLOR,
    createdAt: created,
    updatedAt: (updatedAt as number | undefined) ?? created,
  }
  if (comment) value.comment = comment as string
  if (quote) value.quote = quote as string
  if (author) value.author = author as string
  return { ok: true, value }
}

export interface ParsedList {
  annotations: Annotation[]
  /** Entries refused (invalid, duplicate id, or beyond the count limit), with the reason of the first few. */
  skipped: number
  reasons: string[]
}

/** Validate a whole list; invalid entries are skipped and counted. Throws only when `list` is not an array. */
export function parseAnnotationList(list: unknown, ctx: ParseContext = {}): ParsedList {
  if (!Array.isArray(list)) throw new TypeError('Annotations must be an array.')
  const out: Annotation[] = []
  const seen = new Set<string>()
  const reasons: string[] = []
  let skipped = 0
  let totalRects = 0
  const refuse = (index: number, reason: string): void => {
    skipped++
    if (reasons.length < 5) reasons.push(`#${index}: ${reason}`)
  }
  list.forEach((item, i) => {
    if (out.length >= ANNOTATION_LIMITS.maxAnnotations) return refuse(i, 'too many annotations')
    const r = parseAnnotation(item, ctx)
    if (!r.ok) return refuse(i, r.reason)
    if (seen.has(r.value.id)) return refuse(i, 'duplicate id')
    if (totalRects + r.value.rects.length > ANNOTATION_LIMITS.maxTotalRects) return refuse(i, 'too many rectangles in the document')
    seen.add(r.value.id)
    totalRects += r.value.rects.length
    out.push(r.value)
  })
  return { annotations: out, skipped, reasons }
}

/** Like {@link parseAnnotationList}, but a value that is not an array counts as one refused entry (nothing is thrown). */
export function parseAnnotationsLoose(list: unknown, ctx: ParseContext = {}): ParsedList {
  if (list === undefined || list === null) return { annotations: [], skipped: 0, reasons: [] }
  if (!Array.isArray(list)) return { annotations: [], skipped: 1, reasons: ['annotations must be an array'] }
  return parseAnnotationList(list, ctx)
}

/** The `annotations/invalid` warning for a load that skipped entries; `null` when nothing was skipped. */
export function invalidWarning(skipped: number, reasons: string[]): { code: string; message: string; details: unknown } | null {
  return skipped
    ? {
        code: 'annotations/invalid',
        message: `${skipped} annotation(s) were skipped because they are not valid: ${reasons.join('; ')}`,
        details: { skipped, reasons },
      }
    : null
}

let counter = 0
/** A fresh id: unique enough within one document and across sessions. */
export function newAnnotationId(): string {
  const c = (globalThis as { crypto?: Crypto }).crypto
  if (c && typeof c.randomUUID === 'function') return c.randomUUID()
  counter = (counter + 1) % 0xffffff
  return `a-${Date.now().toString(36)}-${counter.toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

export interface BuildContext extends ParseContext {
  now: number
  color: string
  author?: string
  isTaken: (id: string) => boolean
}

/** Build and validate a new annotation from partial input; throws a `TypeError` that says what is wrong. */
export function buildAnnotation(input: NewAnnotation, ctx: BuildContext): Annotation {
  if (!isRecord(input)) throw new TypeError('An annotation must be an object.')
  const id = input.id ?? newAnnotationId()
  const r = parseAnnotation(
    { ...input, id, color: input.color ?? ctx.color, author: input.author ?? ctx.author, createdAt: input.createdAt ?? ctx.now, updatedAt: input.updatedAt ?? ctx.now },
    ctx,
  )
  if (!r.ok) throw new TypeError(`Invalid annotation: ${r.reason}.`)
  if (ctx.isTaken(r.value.id)) throw new TypeError(`Invalid annotation: id "${r.value.id}" is already used.`)
  return r.value
}

/** Apply a patch and validate the result; the id and `createdAt` never change. */
export function patchAnnotation(current: Annotation, patch: AnnotationPatch, ctx: { now: number } & ParseContext): Annotation {
  if (!isRecord(patch)) throw new TypeError('A patch must be an object.')
  const next: Record<string, unknown> = { ...current }
  for (const key of ['page', 'rects', 'color', 'quote', 'author'] as const) if (key in patch && patch[key] !== undefined) next[key] = patch[key]
  if ('comment' in patch) next.comment = patch.comment === '' || patch.comment === undefined ? undefined : patch.comment
  next.updatedAt = Math.max(ctx.now, current.createdAt)
  const r = parseAnnotation(next, ctx)
  if (!r.ok) throw new TypeError(`Invalid annotation patch: ${r.reason}.`)
  return r.value
}

export function cloneAnnotation(a: Annotation): Annotation {
  return { ...a, rects: a.rects.map((r) => ({ ...r })) }
}

// --- Geometry ---------------------------------------------------------------------------------------------------
//
// An annotation lives on the UNROTATED page (W x H points). The page is shown turned clockwise by 0/90/180/270
// degrees. These functions map a rectangle between the two; "display" coordinates are points on the turned page
// (its width and height swap for 90 and 270).

export function displaySize(size: PageSize, rotation: Rotation): PageSize {
  return rotation % 180 ? { width: size.height, height: size.width } : size
}

/** A rectangle of the unrotated page, as it appears on the page turned by `rotation`. */
export function rectToDisplay(r: AnnotationRect, size: PageSize, rotation: Rotation): AnnotationRect {
  const { width: W, height: H } = size
  switch (rotation) {
    case 90:
      return { x: H - r.y - r.h, y: r.x, w: r.h, h: r.w }
    case 180:
      return { x: W - r.x - r.w, y: H - r.y - r.h, w: r.w, h: r.h }
    case 270:
      return { x: r.y, y: W - r.x - r.w, w: r.h, h: r.w }
    default:
      return { ...r }
  }
}

/** The inverse of {@link rectToDisplay}. */
export function rectFromDisplay(d: AnnotationRect, size: PageSize, rotation: Rotation): AnnotationRect {
  const { width: W, height: H } = size
  switch (rotation) {
    case 90:
      return { x: d.y, y: H - d.x - d.w, w: d.h, h: d.w }
    case 180:
      return { x: W - d.x - d.w, y: H - d.y - d.h, w: d.w, h: d.h }
    case 270:
      return { x: W - d.y - d.h, y: d.x, w: d.h, h: d.w }
    default:
      return { ...d }
  }
}

/** A rectangle of the unrotated page as CSS px on the turned page drawn at `scale` px per point. */
export function pageRectToCss(r: AnnotationRect, size: PageSize, rotation: Rotation, scale: number): AnnotationRect {
  const d = rectToDisplay(r, size, rotation)
  return { x: d.x * scale, y: d.y * scale, w: d.w * scale, h: d.h * scale }
}

/** The inverse of {@link pageRectToCss}. */
export function cssRectToPage(c: AnnotationRect, size: PageSize, rotation: Rotation, scale: number): AnnotationRect {
  return rectFromDisplay({ x: c.x / scale, y: c.y / scale, w: c.w / scale, h: c.h / scale }, size, rotation)
}

/** A point given as CSS px from the top-left of the turned page box (drawn at `scale` px per point) to page points. */
export function cssPointToPage(px: { x: number; y: number }, size: PageSize, rotation: Rotation, scale: number): { x: number; y: number } {
  const r = cssRectToPage({ x: px.x, y: px.y, w: 0, h: 0 }, size, rotation, scale)
  return { x: r.x, y: r.y }
}

/** A rectangle as fractions (0..1) of the turned page box, for percentage positioning that follows any zoom. */
export function rectToFractions(r: AnnotationRect, size: PageSize, rotation: Rotation): AnnotationRect {
  const d = rectToDisplay(r, size, rotation)
  const s = displaySize(size, rotation)
  return { x: d.x / s.width, y: d.y / s.height, w: d.w / s.width, h: d.h / s.height }
}

/** Fractions of the UNROTATED page box (what `DocumentSelection.rects` reports) to page points. */
export function fractionRectToPage(f: { x: number; y: number; width: number; height: number }, size: PageSize): AnnotationRect {
  return { x: f.x * size.width, y: f.y * size.height, w: f.width * size.width, h: f.height * size.height }
}

/** Whether a page point lies inside a rectangle (edges included). */
export function rectContains(r: AnnotationRect, p: { x: number; y: number }): boolean {
  return p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h
}

/** Round to 0.01 pt: plenty for a page and keeps stored JSON short. */
export const roundPt = (n: number): number => Math.round(n * 100) / 100
