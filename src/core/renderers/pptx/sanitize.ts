import type JSZip from 'jszip'
import { RenderError } from '../../types'
import {
  CONTENT_TYPES_PATH,
  PART_CONTENT_TYPES,
  PRESENTATION_PATH,
  parseOverrides,
  zipText,
  type PptxInspection,
} from './inspect'

export interface SanitizeWarning {
  code: string
  message: string
  details?: unknown
}

export interface SanitizeResult {
  /** True when any zip entry was rewritten (regenerate the buffer). */
  changed: boolean
  warnings: SanitizeWarning[]
}

/** Default 16:9 slide size (13.333in × 7.5in) in EMU. */
export const DEFAULT_SLIDE_SIZE = { cx: 12192000, cy: 6858000 }

/**
 * Repair the package structures that make `pptx-preview` silently render
 * nothing. Every change is best-effort, minimal, and reported as a warning so
 * consumers (and bug reports) can see what was done.
 */
export async function sanitizePptx(zip: JSZip, inspection: PptxInspection): Promise<SanitizeResult> {
  const warnings: SanitizeWarning[] = []
  let changed = false
  const files = new Set(Object.keys(zip.files).filter((n) => !zip.files[n]!.dir))

  // ---- [Content_Types].xml ------------------------------------------------
  let ct = (await zipText(zip, CONTENT_TYPES_PATH)) ?? ''
  const originalCt = ct

  if (ct.charCodeAt(0) === 0xfeff) {
    ct = ct.slice(1)
    warnings.push({ code: 'pptx/stripped-bom', message: 'Removed a UTF-8 BOM from [Content_Types].xml.' })
  }

  const prefix = /<([\w.-]+):Types\b/.exec(ct)?.[1]
  if (prefix) {
    const esc = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    ct = ct
      .replace(new RegExp(`<${esc}:`, 'g'), '<')
      .replace(new RegExp(`</${esc}:`, 'g'), '</')
      .replace(new RegExp(`\\sxmlns:${esc}=`, 'g'), ' xmlns=')
    warnings.push({
      code: 'pptx/normalized-content-types',
      message: `Removed the "${prefix}:" namespace prefix from [Content_Types].xml.`,
    })
  }

  if (inspection.missingParts.length) {
    const missing = new Set(inspection.missingParts.map((p) => '/' + p))
    const removed: string[] = []
    ct = ct.replace(/<Override\b[^>]*?\/?>/g, (m) => {
      const part = /PartName\s*=\s*"([^"]*)"/.exec(m)?.[1]
      if (part && missing.has(part)) {
        removed.push(part)
        return ''
      }
      return m
    })
    if (removed.length) {
      warnings.push({
        code: 'pptx/removed-phantom-overrides',
        message: `Removed ${removed.length} Content_Types override(s) for parts missing from the package.`,
        details: { parts: removed },
      })
    }
  }

  // Add Overrides for real parts the engine would otherwise never see.
  const overridden = new Set(parseOverrides(ct).map((o) => o.partName.replace(/^\//, '')))
  const added: string[] = []
  for (const path of [...files].sort()) {
    if (overridden.has(path)) continue
    const type = PART_CONTENT_TYPES.find((t) => t.pattern.test(path))
    if (!type) continue
    added.push(path)
    ct = ct.replace(/<\/Types>\s*$/, `<Override PartName="/${path}" ContentType="${type.contentType}"/></Types>`)
  }
  if (added.length) {
    warnings.push({
      code: 'pptx/added-overrides',
      message: `Declared ${added.length} part(s) in [Content_Types].xml that were only covered by <Default> entries.`,
      details: { parts: added },
    })
  }

  if (ct !== originalCt) {
    zip.file(CONTENT_TYPES_PATH, ct)
    changed = true
  }

  // ---- presentation.xml --------------------------------------------------
  if (!inspection.slideSize) {
    const pres = await zipText(zip, PRESENTATION_PATH)
    if (pres && !/<(?:[\w.-]+:)?sldSz\b/.test(pres)) {
      const tag = `<p:sldSz cx="${DEFAULT_SLIDE_SIZE.cx}" cy="${DEFAULT_SLIDE_SIZE.cy}"/>`
      const patched = /<(?:[\w.-]+:)?notesSz\b/.test(pres)
        ? pres.replace(/<((?:[\w.-]+:)?)notesSz\b/, `${tag}<$1notesSz`)
        : pres.replace(/<\/((?:[\w.-]+:)?)presentation>\s*$/, `${tag}</$1presentation>`)
      if (patched !== pres) {
        zip.file(PRESENTATION_PATH, patched)
        changed = true
        warnings.push({
          code: 'pptx/injected-slide-size',
          message: 'presentation.xml had no slide size; assumed 16:9 (13.33in × 7.5in).',
        })
      }
    }
  }

  return { changed, warnings }
}

// ---------------------------------------------------------------------------
// Untrusted-content clean-up (before the engine sees the package)
// ---------------------------------------------------------------------------

/** 1×1 transparent PNG that stands in for a picture the deck links from elsewhere. */
const BLOCKED_PNG = Uint8Array.from(
  atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==')
    .split('')
    .map((c) => c.charCodeAt(0)),
)
/** Name starts with `image`: the engine's own media loader only looks at `ppt/media/image*`. */
export const BLOCKED_IMAGE_PATH = 'ppt/media/imageodvblocked.png'

const REL_PART = /^(?:.*\/)?_rels\/[^/]+\.rels$|^_rels\/\.rels$/
/** Parts that are never XML text: pictures, media, embedded packages and fonts. */

/** Relationship types whose targets are binary. */


const isExternalRel = (el: Element): boolean =>
  /^external$/i.test(el.getAttribute('TargetMode') ?? '') ||
  /^(?:[a-z][a-z0-9+.-]*:|\/\/|\\\\)/i.test((el.getAttribute('Target') ?? '').trim())

/** The path of `to` relative to the directory of the part a `.rels` file belongs to. */
function relativeTo(relsPath: string, to: string): string {
  const partDir = relsPath.replace(/(?:^|\/)_rels\/[^/]*$/, '')
  const depth = partDir ? partDir.split('/').length : 0
  const toParts = to.split('/')
  // Both live under `ppt/`; climb out of the part's directory, then walk down.
  const common = partDir.split('/').filter((p, i) => p && p === toParts[i]).length
  return '../'.repeat(Math.max(0, depth - common)) + toParts.slice(common).join('/')
}


export interface PackageCleanResult {
  changed: boolean
  /** Relationships that pointed outside the package and were removed or neutralized. */
  externalRelationships: number
}

const CDATA_OPEN = [0x3c, 0x21, 0x5b, 0x43, 0x44, 0x41, 0x54, 0x41, 0x5b] // <![CDATA[
const CDATA_CLOSE = [0x5d, 0x5d, 0x3e] // ]]>
const AMP = [0x26, 0x61, 0x6d, 0x70, 0x3b] // &amp;
const LT = [0x26, 0x6c, 0x74, 0x3b] // &lt;
const GT = [0x26, 0x67, 0x74, 0x3b] // &gt;

function indexOfBytes(bytes: Uint8Array, needle: number[], from: number): number {
  const first = needle[0]!
  const last = bytes.length - needle.length
  // Jump between candidate first bytes with the native search; compare the rest by hand.
  for (let i = bytes.indexOf(first, from); i !== -1 && i <= last; i = bytes.indexOf(first, i + 1)) {
    let j = 1
    while (j < needle.length && bytes[i + j] === needle[j]) j++
    if (j === needle.length) return i
  }
  return -1
}

/** Most bytes one entry may grow to when its CDATA is escaped (`<` and `>` become 4 bytes, `&` 5). */
export const MAX_CDATA_OUTPUT = 64 * 1024 * 1024

const unsafe = (message: string): RenderError =>
  new RenderError(`This presentation ${message} and was not opened.`, 'PPTX_UNSAFE', 'pptx')

/**
 * Replace every `<![CDATA[…]]>` section with its content escaped as XML text (`&`, `<`, `>`),
 * working on raw bytes so nothing outside the sections changes (UTF-8 multi-byte sequences
 * never contain these ASCII bytes). The output size is computed first and written into one
 * buffer, capped at {@link MAX_CDATA_OUTPUT}.
 *
 * Fails closed with RenderError `PPTX_UNSAFE` for an unterminated section, for output over the
 * cap, and when the result would still contain a CDATA marker (removing a section can join the
 * bytes around it into a new one, e.g. `<!` + `<![CDATA[]]>` + `[CDATA[`). Returns the same
 * array when there is nothing to change.
 */
export function escapeCdataBytes(bytes: Uint8Array): Uint8Array {
  const sections: Array<[number, number]> = [] // [content start, content end]
  let size = bytes.length
  for (let at = indexOfBytes(bytes, CDATA_OPEN, 0); at >= 0; ) {
    const start = at + CDATA_OPEN.length
    const end = indexOfBytes(bytes, CDATA_CLOSE, start)
    if (end < 0) throw unsafe('has an unterminated CDATA section')
    size -= CDATA_OPEN.length + CDATA_CLOSE.length
    for (let i = start; i < end; i++) {
      const b = bytes[i]!
      if (b === 0x26) size += AMP.length - 1
      else if (b === 0x3c || b === 0x3e) size += LT.length - 1
    }
    if (size > MAX_CDATA_OUTPUT) throw unsafe('has text that grows too large when made safe')
    sections.push([start, end])
    at = indexOfBytes(bytes, CDATA_OPEN, end + CDATA_CLOSE.length)
  }
  if (sections.length === 0) return bytes

  const out = new Uint8Array(size)
  let o = 0
  let last = 0
  for (const [start, end] of sections) {
    out.set(bytes.subarray(last, start - CDATA_OPEN.length), o)
    o += start - CDATA_OPEN.length - last
    for (let i = start; i < end; i++) {
      const b = bytes[i]!
      const rep = b === 0x26 ? AMP : b === 0x3c ? LT : b === 0x3e ? GT : undefined
      if (rep) {
        out.set(rep, o)
        o += rep.length
      } else out[o++] = b
    }
    last = end + CDATA_CLOSE.length
  }
  out.set(bytes.subarray(last), o)
  // Removing a section joins the bytes around it: never hand the engine a marker it could still parse.
  if (indexOfBytes(out, CDATA_OPEN, 0) >= 0) throw unsafe('has CDATA sections nested in a way that can hide markup')
  return out
}

/**
 * pptx-preview resolves every relationship target as a path inside the
 * package, so an external one ends up as `src="undefined"` (a request to the
 * host page's own origin) or `url("undefined")`. Remove them up front:
 *  - external pictures are pointed at a transparent 1×1 PNG so the slide keeps
 *    its layout and the engine doesn't choke on a missing picture;
 *  - every other external relationship (hyperlinks, linked media, OLE) goes;
 *  - CDATA sections in text parts are turned into escaped text, because the
 *    engine writes run text with `innerHTML`.
 */
export async function cleanUntrustedPackage(zip: JSZip): Promise<PackageCleanResult> {
  let externalRelationships = 0
  let changed = false
  let needsPlaceholder = false
  for (const name of Object.keys(zip.files)) {
    const entry = zip.files[name]!
    if (entry.dir || !REL_PART.test(name)) continue
    const xml = await entry.async('string')
    if (!/external|:|\/\//i.test(xml)) continue
    const doc = new DOMParser().parseFromString(xml, 'application/xml')
    if (doc.getElementsByTagName('parsererror').length > 0) {
      // Fail closed: the engine's parser is more lenient than ours and could still find an
      // external target in a relationships file we can't read, so drop the file.
      zip.remove(name)
      externalRelationships++
      changed = true
      continue
    }
    let touched = false
    for (const rel of Array.from(doc.getElementsByTagName('Relationship'))) {
      if (!isExternalRel(rel)) continue
      touched = true
      externalRelationships++
      if (/\/image$/i.test(rel.getAttribute('Type') ?? '')) {
        rel.removeAttribute('TargetMode')
        rel.setAttribute('Target', relativeTo(name, BLOCKED_IMAGE_PATH))
        needsPlaceholder = true
      } else rel.parentNode?.removeChild(rel)
    }
    if (touched) {
      zip.file(name, new XMLSerializer().serializeToString(doc))
      changed = true
    }
  }

  // CDATA becomes escaped text in EVERY entry that contains a CDATA section, whatever its name,
  // folder or leading bytes: the engine finds parts through overrides and relationships, and its
  // XML parser skips junk before the first tag, so neither names nor a "looks like XML" check can
  // be trusted. The rewrite is done on the raw bytes and touches only the CDATA sections, so a
  // binary entry that happens to contain the marker keeps every other byte.
  for (const name of Object.keys(zip.files)) {
    const entry = zip.files[name]!
    if (entry.dir) continue
    const bytes: Uint8Array = await entry.async('uint8array')
    const escaped = escapeCdataBytes(bytes)
    if (escaped === bytes) continue
    zip.file(name, escaped)
    changed = true
  }
  if (needsPlaceholder) zip.file(BLOCKED_IMAGE_PATH, BLOCKED_PNG)
  return { changed, externalRelationships }
}
