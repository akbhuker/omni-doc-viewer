/**
 * A small, dependency-free RTF parser. Pure (no DOM): bytes in, a plain
 * document model out, so it is unit-testable in Node and safe to run on
 * untrusted input.
 *
 * Design notes
 *  - One iterative pass over the bytes with an explicit state stack, so nesting
 *    depth costs heap, never call stack; every loop iteration advances the
 *    cursor, so malformed or truncated input cannot hang it.
 *  - It produces a *readable preview*, not a layout engine: character
 *    formatting, paragraphs, alignment/indents, simple tables, lists markers,
 *    PNG/JPEG pictures and http(s)/mailto hyperlinks. Everything else
 *    (headers/footers, styles, shapes, OLE objects...) is skipped.
 */

import { decodeWindows1252 } from '../../encoding'

/** Character formatting (immutable: a change creates a new object). */
export interface RtfFormat {
  bold: boolean
  italic: boolean
  underline: boolean
  strike: boolean
  sup: boolean
  sub: boolean
  /** Point size. */
  size?: number
  /** `#rrggbb` */
  color?: string
  /** `#rrggbb` background / highlight. */
  background?: string
  /** Index into {@link RtfDocument.fonts}. */
  font?: number
}

export type RtfRun =
  | { type: 'text'; text: string; fmt: RtfFormat; href?: string }
  | { type: 'break' }
  | { type: 'image'; mime: 'image/png' | 'image/jpeg'; bytes: Uint8Array; width?: number; height?: number }

export interface RtfParagraph {
  kind: 'p'
  runs: RtfRun[]
  align?: 'left' | 'center' | 'right' | 'justify'
  /** Twips. */
  leftIndent?: number
  rightIndent?: number
  firstIndent?: number
  spaceBefore?: number
  spaceAfter?: number
  /** List marker text (from \listtext / \pntext), e.g. "•" or "1.". */
  marker?: string
}

export interface RtfCell {
  colSpan: number
  /** Width in twips, when the row defines cell boundaries. */
  width?: number
  blocks: RtfParagraph[]
}

export interface RtfTable {
  kind: 'table'
  rows: RtfCell[][]
}

export type RtfBlock = RtfParagraph | RtfTable

export interface RtfDocument {
  blocks: RtfBlock[]
  /** Font index -> safe CSS `font-family` value. */
  fonts: Record<number, string>
  defaultFont?: number
  /** A size limit stopped the parse early. */
  truncated: boolean
  /** Pictures in formats we can't show (EMF, WMF, ...). */
  unsupportedPictures: number
  /** The input started with `{\rtf`. */
  hasHeader: boolean
}

export interface RtfParseOptions {
  /** Stop after this many characters of text (default 20 million). */
  maxChars?: number
  /** Stop after this many blocks (default 200 000). */
  maxBlocks?: number
  /** Deepest group nesting that keeps its own state; deeper groups are skipped (default 4000). */
  maxDepth?: number
}

// --- constants ---------------------------------------------------------------

const DEFAULT_FMT: RtfFormat = { bold: false, italic: false, underline: false, strike: false, sup: false, sub: false }

interface ParaFmt {
  align?: RtfParagraph['align']
  li?: number
  ri?: number
  fi?: number
  sb?: number
  sa?: number
  intbl: boolean
}
const DEFAULT_PF: ParaFmt = { intbl: false }

/** Destinations that never contribute visible body text. */
const SKIP_DESTINATIONS = new Set([
  'stylesheet', 'info', 'header', 'headerl', 'headerr', 'headerf', 'footer', 'footerl', 'footerr', 'footerf',
  'footnote', 'listtable', 'listoverridetable', 'revtbl', 'rsidtbl', 'generator', 'themedata',
  'colorschememapping', 'latentstyles', 'datastore', 'xmlnstbl', 'nonshppict', 'pgdsctbl', 'filetbl',
  'template', 'private', 'protusertbl', 'userprops', 'wgrffmtfilter', 'fchars', 'lchars', 'ftnsep', 'ftnsepc',
  'aftnsep', 'aftnsepc', 'ftncn', 'aftncn', 'pnseclvl', 'blipuid', 'bkmkstart', 'bkmkend', 'annotation',
  'atnauthor', 'atnid', 'atntime', 'atnref', 'xe', 'tc', 'tcn', 'txe', 'rxe', 'mmathpr', 'shpinst', 'objdata',
  'falt', 'panose', 'fontemb', 'fontfile', 'pn', 'password', 'passwordhash',
])

/** Destinations whose content is rendered like normal body text. */
const TRANSPARENT_DESTINATIONS = new Set(['field', 'fldrslt', 'shppict', 'object', 'result'])

const SPECIAL_CHARS: Record<string, string> = {
  emdash: '\u2014',
  endash: '\u2013',
  bullet: '\u2022',
  lquote: '\u2018',
  rquote: '\u2019',
  ldblquote: '\u201c',
  rdblquote: '\u201d',
  emspace: '\u2003',
  enspace: '\u2002',
  qmspace: '\u2005',
  zwj: '\u200d',
  zwnj: '\u200c',
  ltrmark: '\u200e',
  rtlmark: '\u200f',
}

const FAMILY_CLASSES: Record<string, string> = {
  froman: 'serif',
  fswiss: 'sans-serif',
  fmodern: 'monospace',
  fscript: 'cursive',
  fdecor: 'fantasy',
  ftech: '',
  fnil: '',
  fbidi: '',
}

/** \fcharset values -> TextDecoder labels (only the simple, well-known ones). */
const CHARSET_LABELS: Record<number, string> = {
  77: 'macintosh',
  128: 'shift_jis',
  129: 'euc-kr',
  134: 'gbk',
  136: 'big5',
  161: 'windows-1253',
  162: 'windows-1254',
  163: 'windows-1258',
  177: 'windows-1255',
  178: 'windows-1256',
  186: 'windows-1257',
  204: 'windows-1251',
  222: 'windows-874',
  238: 'windows-1250',
}

const CODEPAGE_LABELS: Record<number, string> = {
  437: 'ibm866', // not exact; the closest label every runtime offers
  708: 'windows-1256',
  866: 'ibm866',
  874: 'windows-874',
  932: 'shift_jis',
  936: 'gbk',
  949: 'euc-kr',
  950: 'big5',
  1250: 'windows-1250',
  1251: 'windows-1251',
  1252: 'windows-1252',
  1253: 'windows-1253',
  1254: 'windows-1254',
  1255: 'windows-1255',
  1256: 'windows-1256',
  1257: 'windows-1257',
  1258: 'windows-1258',
  10000: 'macintosh',
  65001: 'utf-8',
}

const MAX_PICTURE_BYTES = 32 * 1024 * 1024

// --- internals ----------------------------------------------------------------

type Sink = 'doc' | 'skip' | 'fonttbl' | 'colortbl' | 'fldinst' | 'pict' | 'listtext'

interface Pict {
  kind?: 'png' | 'jpeg' | 'other'
  goalW?: number
  goalH?: number
  picW?: number
  picH?: number
  scaleX: number
  scaleY: number
  bytes: Uint8Array
  length: number
  nibble: number
  oversize: boolean
}

interface GState {
  fmt: RtfFormat
  pf: ParaFmt
  uc: number
  sink: Sink
  /** Current font index (inherited). */
  font: number | undefined
  href: string | undefined
  /** First token in this group so far (destination keywords only count here). */
  fresh: boolean
  star: boolean
  /** Which destination this group opened (so it can be finished on `}`), not inherited. */
  owns: 'pict' | 'fldinst' | 'listtext' | undefined
  pict: Pict | undefined
}

interface RowState {
  defs: Array<{ right: number; merge?: 'first' | 'cont' }>
  cells: RtfParagraph[][]
  pendingMerge?: 'first' | 'cont'
}

const hexValue = (c: number): number =>
  c >= 48 && c <= 57 ? c - 48 : c >= 97 && c <= 102 ? c - 87 : c >= 65 && c <= 70 ? c - 55 : -1

interface ByteDecoder {
  decode(bytes: Uint8Array): string
}
const decoderCache = new Map<string, ByteDecoder>()
function decoderFor(label: string): ByteDecoder {
  let d = decoderCache.get(label)
  if (!d) {
    if (label === 'windows-1252') {
      // Node maps this label to Latin-1; apply the real table ourselves.
      d = { decode: decodeWindows1252 }
    } else {
      try {
        d = new TextDecoder(label)
      } catch {
        d = { decode: decodeWindows1252 }
      }
    }
    decoderCache.set(label, d)
  }
  return d
}

function toHex(n: number): string {
  const v = Math.max(0, Math.min(255, Math.round(n)))
  return v.toString(16).padStart(2, '0')
}

function fontCss(name: string, klass: string): string | undefined {
  const lower = name.toLowerCase()
  if (/^(symbol|wingdings|webdings|marlett)/.test(lower)) return undefined // glyph fonts: their codes mean nothing in a text font
  let generic = FAMILY_CLASSES[klass] ?? ''
  if (!generic) {
    if (/courier|consolas|mono|menlo|lucida console/.test(lower)) generic = 'monospace'
    else if (/times|georgia|garamond|cambria|palatino|bookman|minion|serif(?!.*sans)/.test(lower)) generic = 'serif'
    else if (/arial|helvetica|calibri|verdana|tahoma|segoe|sans|trebuchet|roboto|open/.test(lower)) generic = 'sans-serif'
  }
  const safe = name.replace(/[^A-Za-z0-9 _-]/g, '').trim().slice(0, 40)
  if (!safe && !generic) return undefined
  return safe ? (generic ? `"${safe}", ${generic}` : `"${safe}"`) : generic
}

function normalizeMarker(raw: string): string | undefined {
  const text = raw.replace(/[\t\s\u00a0]+/g, ' ').trim().slice(0, 12)
  if (!text) return undefined
  if (text.length === 1) {
    const c = text.charCodeAt(0)
    if (c === 0xb7 || c === 0x2022 || c === 0xa7 || (c >= 0xf000 && c <= 0xf0ff)) return '\u2022'
    if (text === 'o') return '\u25e6'
  }
  return text
}

function parseHyperlink(instruction: string): string | undefined {
  const m = /^\s*HYPERLINK\b([\s\S]*)$/i.exec(instruction)
  if (!m) return undefined
  const rest = m[1]!
  if (/\\l\s/i.test(rest + ' ')) return undefined // \l = jump to a bookmark in the document
  const quoted = /"([^"]*)"/.exec(rest)
  const candidate = (quoted ? quoted[1]! : (/^\s*(\S+)/.exec(rest)?.[1] ?? '')).trim()
  if (candidate.length === 0 || candidate.length > 2048) return undefined
  // Only these schemes; no whitespace/control characters. Never javascript:/data:/file:.
  // eslint-disable-next-line no-control-regex
  if (!/^(https?:\/\/|mailto:)[^\s\u0000-\u001f\u007f]*$/i.test(candidate)) return undefined
  return candidate
}

const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g

/**
 * Parse RTF. Never throws for any input; returns whatever could be recovered.
 */
export function parseRtf(input: Uint8Array | string, options: RtfParseOptions = {}): RtfDocument {
  const b: Uint8Array = typeof input === 'string' ? latin1Bytes(input) : input
  const n = b.length
  const maxChars = options.maxChars ?? 20_000_000
  const maxBlocks = options.maxBlocks ?? 200_000
  const maxDepth = options.maxDepth ?? 4000

  const doc: RtfDocument = {
    blocks: [],
    fonts: {},
    truncated: false,
    unsupportedPictures: 0,
    hasHeader: false,
  }

  // Document-level tables / settings.
  const colors: Array<string | null> = []
  const fontCharsets = new Map<number, number>()
  let codepage = 'windows-1252'
  let colorCur: { r?: number; g?: number; b?: number } = {}
  let fontCur: { idx: number; klass: string; charset?: number; name: string } | undefined
  let fldBuf = ''
  let markerBuf = ''
  let pendingMarker: string | undefined

  // Output assembly.
  let runs: RtfRun[] = []
  let cellBlocks: RtfParagraph[] = []
  let row: RowState | null = null
  let tableOpen: RtfTable | null = null
  let chars = 0
  let stop = false

  const root: GState = {
    fmt: DEFAULT_FMT,
    pf: DEFAULT_PF,
    uc: 1,
    sink: 'doc',
    font: undefined,
    href: undefined,
    fresh: true,
    star: false,
    owns: undefined,
    pict: undefined,
  }
  const stack: GState[] = [root]
  let cur = root
  /** Groups opened beyond `maxDepth`: their content is ignored until they close. */
  let overflow = 0
  let skipChars = 0
  let pending: number[] = []

  // --- paragraph / table assembly ---------------------------------------------

  function makeParagraph(): RtfParagraph {
    const pf = cur.pf
    const p: RtfParagraph = { kind: 'p', runs }
    if (pf.align) p.align = pf.align
    if (pf.li) p.leftIndent = pf.li
    if (pf.ri) p.rightIndent = pf.ri
    if (pf.fi) p.firstIndent = pf.fi
    if (pf.sb) p.spaceBefore = pf.sb
    if (pf.sa) p.spaceAfter = pf.sa
    if (pendingMarker) {
      p.marker = pendingMarker
      pendingMarker = undefined
    }
    runs = []
    return p
  }

  function pushBlock(block: RtfBlock): void {
    if (doc.blocks.length >= maxBlocks) {
      doc.truncated = true
      stop = true
      return
    }
    doc.blocks.push(block)
  }

  function endParagraph(): void {
    flushPending()
    const p = makeParagraph()
    if (cur.pf.intbl && row) {
      cellBlocks.push(p)
    } else {
      tableOpen = null
      pushBlock(p)
    }
  }

  function endCell(): void {
    flushPending()
    if (!row) row = { defs: [], cells: [] }
    if (runs.length > 0 || cellBlocks.length === 0) cellBlocks.push(makeParagraph())
    row.cells.push(cellBlocks)
    cellBlocks = []
  }

  function endRow(): void {
    flushPending()
    if (!row) return
    if (runs.length > 0 || cellBlocks.length > 0) endCell()
    const r = row
    row = null
    if (r.cells.length === 0) return
    const cells: RtfCell[] = []
    let prevRight = 0
    for (let k = 0; k < r.cells.length; k++) {
      const def = r.defs[k]
      const width = def ? Math.max(0, def.right - prevRight) : undefined
      if (def) prevRight = def.right
      if (def?.merge === 'cont' && cells.length > 0) {
        const last = cells[cells.length - 1]!
        last.colSpan += 1
        if (width !== undefined) last.width = (last.width ?? 0) + width
        continue
      }
      cells.push({ colSpan: 1, width, blocks: r.cells[k]! })
    }
    if (!tableOpen) {
      tableOpen = { kind: 'table', rows: [] }
      pushBlock(tableOpen)
    }
    tableOpen.rows.push(cells)
  }

  // --- text emission ------------------------------------------------------------

  function addRunText(text: string): void {
    if (!text) return
    chars += text.length
    if (chars > maxChars) {
      doc.truncated = true
      stop = true
      return
    }
    const last = runs[runs.length - 1]
    if (last && last.type === 'text' && last.fmt === cur.fmt && last.href === cur.href) last.text += text
    else {
      const run: RtfRun = { type: 'text', text, fmt: cur.fmt }
      if (cur.href) run.href = cur.href
      runs.push(run)
    }
  }

  function commitFont(): void {
    if (!fontCur) return
    const name = fontCur.name.replace(/;/g, '').trim()
    if (fontCur.charset !== undefined) fontCharsets.set(fontCur.idx, fontCur.charset)
    const css = fontCss(name, fontCur.klass)
    if (css) doc.fonts[fontCur.idx] = css
    fontCur = undefined
  }

  function commitColor(): void {
    const { r, g, b: blue } = colorCur
    colors.push(r === undefined && g === undefined && blue === undefined ? null : `#${toHex(r ?? 0)}${toHex(g ?? 0)}${toHex(blue ?? 0)}`)
    colorCur = {}
  }

  /** Route decoded text to wherever the current group sends it. */
  function emitText(text: string): void {
    if (!text) return
    switch (cur.sink) {
      case 'doc':
        addRunText(text)
        break
      case 'listtext':
        markerBuf += text
        break
      case 'fldinst':
        if (fldBuf.length < 4096) fldBuf += text
        break
      case 'fonttbl': {
        let rest = text
        for (;;) {
          const semi = rest.indexOf(';')
          if (semi < 0) {
            if (fontCur && fontCur.name.length < 200) fontCur.name += rest
            break
          }
          if (fontCur && fontCur.name.length < 200) fontCur.name += rest.slice(0, semi)
          commitFont()
          rest = rest.slice(semi + 1)
        }
        break
      }
      case 'colortbl': {
        for (const ch of text) if (ch === ';') commitColor()
        break
      }
      default:
        break // 'skip' / 'pict'
    }
  }

  function currentDecoder(): ByteDecoder {
    const cs = cur.font !== undefined ? fontCharsets.get(cur.font) : undefined
    const label = cs !== undefined ? CHARSET_LABELS[cs] : undefined
    return decoderFor(label ?? codepage)
  }

  function flushPending(): void {
    if (pending.length === 0) return
    const bytes = Uint8Array.from(pending)
    pending = []
    emitText(currentDecoder().decode(bytes))
  }

  // --- group handling -------------------------------------------------------------

  function openGroup(): void {
    flushPending()
    skipChars = 0
    if (overflow > 0 || stack.length >= maxDepth) {
      overflow++
      return
    }
    cur = { ...cur, fresh: true, star: false, owns: undefined }
    stack.push(cur)
  }

  function closeGroup(): void {
    flushPending()
    skipChars = 0
    if (overflow > 0) {
      overflow--
      return
    }
    if (stack.length <= 1) return // stray `}`
    // Closing the document group: a last paragraph without \par still keeps its own formatting.
    if (stack.length === 2 && cur.sink === 'doc' && runs.length > 0) endParagraph()
    const closing = stack.pop()!
    cur = stack[stack.length - 1]!
    if (closing.owns === 'pict' && closing.pict) finishPicture(closing.pict)
    else if (closing.owns === 'fldinst') {
      const href = parseHyperlink(fldBuf)
      fldBuf = ''
      // The field group is `cur` now; its \fldrslt sibling inherits the link.
      cur.href = href
    } else if (closing.owns === 'listtext') {
      pendingMarker = normalizeMarker(markerBuf)
      markerBuf = ''
    } else if (closing.sink === 'fonttbl' && fontCur) commitFont()
  }

  function finishPicture(p: Pict): void {
    if (p.kind !== 'png' && p.kind !== 'jpeg') {
      doc.unsupportedPictures++
      return
    }
    if (p.oversize || p.length === 0) return
    const data = p.bytes.subarray(0, p.length)
    const isPng = data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47
    const isJpeg = data[0] === 0xff && data[1] === 0xd8
    if (p.kind === 'png' ? !isPng : !isJpeg) return
    const sx = p.scaleX / 100
    const sy = p.scaleY / 100
    const image: RtfRun & { type: 'image' } = { type: 'image', mime: p.kind === 'png' ? 'image/png' : 'image/jpeg', bytes: data.slice() }
    if (p.goalW && p.goalH) {
      image.width = p.goalW * sx
      image.height = p.goalH * sy
    }
    if (cur.sink === 'doc') runs.push(image)
  }

  function enterDestination(name: string): boolean {
    // Returns true when the word was consumed as a destination keyword.
    if (cur.sink === 'skip') return true
    if (name === 'fonttbl') {
      cur.sink = 'fonttbl'
      return true
    }
    if (name === 'colortbl') {
      cur.sink = 'colortbl'
      colorCur = {}
      return true
    }
    if (name === 'pict') {
      cur.sink = 'pict'
      cur.owns = 'pict'
      cur.pict = { scaleX: 100, scaleY: 100, bytes: new Uint8Array(1024), length: 0, nibble: -1, oversize: false }
      return true
    }
    if (name === 'fldinst') {
      cur.sink = 'fldinst'
      cur.owns = 'fldinst'
      fldBuf = ''
      return true
    }
    if (name === 'listtext' || name === 'pntext') {
      cur.sink = 'listtext'
      cur.owns = 'listtext'
      markerBuf = ''
      return true
    }
    if (name === 'field') {
      cur.href = undefined
      return true
    }
    if (TRANSPARENT_DESTINATIONS.has(name)) return true
    if (SKIP_DESTINATIONS.has(name) || cur.star) {
      cur.sink = 'skip'
      return true
    }
    return false
  }

  // --- control words ---------------------------------------------------------------

  const setFmt = (patch: Partial<RtfFormat>): void => {
    const next = { ...cur.fmt, ...patch }
    for (const k of Object.keys(patch) as Array<keyof RtfFormat>) {
      if (cur.fmt[k] !== next[k]) {
        cur.fmt = next
        return
      }
    }
  }
  const setPf = (patch: Partial<ParaFmt>): void => {
    cur.pf = { ...cur.pf, ...patch }
  }

  function applyFontWord(name: string, param: number | undefined): void {
    // Inside \fonttbl: \fN starts an entry; class words and \fcharset describe it.
    if (name === 'f' && param !== undefined) {
      if (fontCur && fontCur.name.trim()) commitFont()
      fontCur = { idx: param, klass: '', name: '' }
    } else if (fontCur && name in FAMILY_CLASSES) fontCur.klass = name
    else if (fontCur && name === 'fcharset' && param !== undefined) fontCur.charset = param
  }

  function applyPictWord(name: string, param: number | undefined): void {
    const p = cur.pict
    if (!p) return
    switch (name) {
      case 'pngblip':
        p.kind = 'png'
        break
      case 'jpegblip':
        p.kind = 'jpeg'
        break
      case 'emfblip':
      case 'wmetafile':
      case 'macpict':
      case 'pmmetafile':
      case 'dibitmap':
      case 'wbitmap':
        if (!p.kind) p.kind = 'other'
        break
      case 'picwgoal':
        p.goalW = param
        break
      case 'pichgoal':
        p.goalH = param
        break
      case 'picw':
        p.picW = param
        break
      case 'pich':
        p.picH = param
        break
      case 'picscalex':
        if (param && param > 0 && param <= 1000) p.scaleX = param
        break
      case 'picscaley':
        if (param && param > 0 && param <= 1000) p.scaleY = param
        break
      default:
        break
    }
  }

  function pictAppend(byte: number): void {
    const p = cur.pict
    if (!p || p.oversize) return
    if (p.length >= MAX_PICTURE_BYTES) {
      p.oversize = true
      return
    }
    if (p.length >= p.bytes.length) {
      const bigger = new Uint8Array(Math.min(MAX_PICTURE_BYTES, p.bytes.length * 2))
      bigger.set(p.bytes)
      p.bytes = bigger
    }
    p.bytes[p.length++] = byte
  }

  function pictFeedHex(from: number, to: number): void {
    const p = cur.pict
    if (!p) return
    for (let k = from; k < to; k++) {
      const v = hexValue(b[k]!)
      if (v < 0) continue
      if (p.nibble < 0) p.nibble = v
      else {
        pictAppend((p.nibble << 4) | v)
        p.nibble = -1
      }
    }
  }

  function applyControl(name: string, param: number | undefined): void {
    const sink = cur.sink
    if (sink === 'skip') return
    if (sink === 'fonttbl') {
      applyFontWord(name, param)
      return
    }
    if (sink === 'colortbl') {
      if (name === 'red') colorCur.r = param ?? 0
      else if (name === 'green') colorCur.g = param ?? 0
      else if (name === 'blue') colorCur.b = param ?? 0
      return
    }
    if (sink === 'pict') {
      applyPictWord(name, param)
      return
    }
    if (sink === 'fldinst') return

    // Header settings (valid anywhere, harmless in a list-text group).
    switch (name) {
      case 'rtf':
        doc.hasHeader = true
        return
      case 'ansicpg':
        if (param !== undefined) codepage = CODEPAGE_LABELS[param] ?? (param > 0 ? `windows-${param}` : 'windows-1252')
        return
      case 'mac':
        codepage = 'macintosh'
        return
      case 'ansi':
        return
      case 'pc':
      case 'pca':
        codepage = 'ibm866'
        return
      case 'deff':
        if (param !== undefined) doc.defaultFont = param
        return
      case 'uc':
        cur.uc = Math.max(0, Math.min(16, param ?? 1))
        return
      case 'u': {
        if (param === undefined) return
        const code = ((param % 65536) + 65536) % 65536
        flushPending()
        emitText(String.fromCharCode(code))
        skipChars = cur.uc
        return
      }
      default:
        break
    }

    const special = SPECIAL_CHARS[name]
    if (special !== undefined) {
      flushPending()
      emitText(special)
      return
    }

    if (sink === 'listtext') {
      // A list marker is only text: a tab, and the font (for its charset).
      if (name === 'tab') emitText('\t')
      else if (name === 'f' && param !== undefined) cur.font = param
      return
    }

    switch (name) {
      // --- character formatting
      case 'plain':
        cur.fmt = cur.font !== undefined ? { ...DEFAULT_FMT, font: cur.font } : DEFAULT_FMT
        return
      case 'b':
        setFmt({ bold: param !== 0 })
        return
      case 'i':
        setFmt({ italic: param !== 0 })
        return
      case 'ul':
        setFmt({ underline: param !== 0 })
        return
      case 'ulnone':
        setFmt({ underline: false })
        return
      case 'strike':
      case 'striked':
        setFmt({ strike: param !== 0 })
        return
      case 'super':
        setFmt({ sup: param !== 0, sub: false })
        return
      case 'sub':
        setFmt({ sub: param !== 0, sup: false })
        return
      case 'nosupersub':
        setFmt({ sup: false, sub: false })
        return
      case 'up':
        setFmt({ sup: (param ?? 6) > 0, sub: false })
        return
      case 'dn':
        setFmt({ sub: (param ?? 6) > 0, sup: false })
        return
      case 'fs':
        if (param !== undefined && param > 0) setFmt({ size: Math.min(400, Math.max(1, param / 2)) })
        return
      case 'f':
        if (param !== undefined) {
          cur.font = param
          setFmt({ font: param })
        }
        return
      case 'cf':
        setFmt({ color: param ? (colors[param] ?? undefined) : undefined })
        return
      case 'cb':
      case 'highlight':
      case 'chcbpat':
        setFmt({ background: param ? (colors[param] ?? undefined) : undefined })
        return
      // --- paragraph formatting
      case 'pard':
        cur.pf = DEFAULT_PF
        return
      case 'ql':
        setPf({ align: 'left' })
        return
      case 'qr':
        setPf({ align: 'right' })
        return
      case 'qc':
        setPf({ align: 'center' })
        return
      case 'qj':
        setPf({ align: 'justify' })
        return
      case 'li':
      case 'fi':
      case 'ri':
      case 'sb':
      case 'sa': {
        if (param === undefined) return
        const v = Math.max(-100_000, Math.min(100_000, param))
        setPf({ [name]: v })
        return
      }
      case 'intbl':
        setPf({ intbl: true })
        return
      // --- breaks
      case 'par':
        endParagraph()
        return
      case 'line':
        flushPending()
        if (cur.sink === 'doc') runs.push({ type: 'break' })
        return
      case 'tab':
        flushPending()
        emitText('\t')
        return
      // --- tables
      case 'trowd':
        if (row && (row.cells.length > 0 || runs.length > 0)) endRow()
        row = { defs: [], cells: [] }
        return
      case 'clmgf':
        if (row) row.pendingMerge = 'first'
        return
      case 'clmrg':
        if (row) row.pendingMerge = 'cont'
        return
      case 'cellx':
        if (row && param !== undefined) {
          row.defs.push({ right: param, merge: row.pendingMerge })
          row.pendingMerge = undefined
        }
        return
      case 'cell':
        endCell()
        return
      case 'nestcell':
        flushPending()
        if (runs.length > 0) endParagraph()
        return
      case 'row':
        endRow()
        return
      default:
        return // unknown / unsupported control word: ignore
    }
  }

  // --- main loop --------------------------------------------------------------------

  let i = 0
  while (i < n && !stop) {
    const c = b[i]!
    if (c === 0x7b) {
      openGroup()
      i++
      continue
    }
    if (c === 0x7d) {
      closeGroup()
      i++
      continue
    }
    if (c === 0x0d || c === 0x0a) {
      i++
      continue
    }
    if (c !== 0x5c) {
      // A run of plain text.
      let j = i + 1
      while (j < n) {
        const d = b[j]!
        if (d === 0x5c || d === 0x7b || d === 0x7d || d === 0x0d || d === 0x0a) break
        j++
      }
      handlePlain(i, j)
      i = j
      continue
    }

    // --- control word / symbol
    const next = i + 1 < n ? b[i + 1]! : -1
    if (next < 0) {
      i++
      continue
    }
    const isLetter = (next >= 0x61 && next <= 0x7a) || (next >= 0x41 && next <= 0x5a)
    if (!isLetter) {
      i += 2
      handleSymbol(next)
      continue
    }
    let j = i + 1
    while (j < n && j - i <= 33 && ((b[j]! >= 0x61 && b[j]! <= 0x7a) || (b[j]! >= 0x41 && b[j]! <= 0x5a))) j++
    const name = latin1(b, i + 1, j)
    let param: number | undefined
    let k = j
    let neg = false
    if (k < n && b[k] === 0x2d) {
      neg = true
      k++
    }
    const digitsStart = k
    let value = 0
    while (k < n && b[k]! >= 0x30 && b[k]! <= 0x39 && k - digitsStart < 10) {
      value = value * 10 + (b[k]! - 0x30)
      k++
    }
    if (k > digitsStart) param = neg ? -value : value
    else k = neg ? j : k // a lone '-' is not part of the word
    if (k < n && b[k] === 0x20) k++ // single delimiter space
    i = k
    handleWord(name, param)
  }

  // --- helpers needing the loop's cursor --------------------------------------------

  function handlePlain(from: number, to: number): void {
    let start = from
    if (skipChars > 0) {
      const take = Math.min(skipChars, to - start)
      start += take
      skipChars -= take
      if (start >= to) return
    }
    if (overflow > 0) return
    cur.fresh = false
    if (cur.sink === 'pict') {
      pictFeedHex(start, to)
      return
    }
    if (cur.sink === 'skip') return
    for (let k = start; k < to; k += 8192) {
      const end = Math.min(to, k + 8192)
      let text = ''
      for (let q = k; q < end; q++) {
        const byte = b[q]!
        if (byte < 0x80) {
          if (pending.length) flushPending() // a multi-byte sequence ends at the first ASCII byte
          text += String.fromCharCode(byte)
        } else {
          if (text) {
            emitText(text)
            text = ''
          }
          pending.push(byte)
        }
      }
      if (text) emitText(text)
    }
  }

  function handleSymbol(sym: number): void {
    if (overflow > 0) return
    if (sym === 0x2a /* * */) {
      flushPending()
      if (cur.fresh) cur.star = true
      return
    }
    cur.fresh = false
    if (sym !== 0x27) flushPending()
    if (sym === 0x27 /* ' */) {
      const hi = i < n ? hexValue(b[i]!) : -1
      const lo = i + 1 < n ? hexValue(b[i + 1]!) : -1
      if (hi < 0 || lo < 0) return
      i += 2
      if (skipChars > 0) {
        skipChars--
        return
      }
      if (cur.sink === 'skip' || cur.sink === 'pict') return
      pending.push((hi << 4) | lo)
      return
    }
    skipChars = 0
    if (cur.sink === 'skip') return
    switch (sym) {
      case 0x5c: // \\
      case 0x7b: // \{
      case 0x7d: // \}
        emitText(String.fromCharCode(sym))
        return
      case 0x7e: // \~
        emitText('\u00a0')
        return
      case 0x5f: // \_
        emitText('\u2011')
        return
      case 0x2d: // \-
        return
      case 0x0d: // backslash + newline = \par
      case 0x0a:
        if (cur.sink === 'doc') endParagraph()
        return
      default:
        return
    }
  }

  function handleWord(name: string, param: number | undefined): void {
    if (overflow > 0) return
    flushPending()
    if (cur.fresh) {
      // Starred (`\*`) groups and known destinations are decided by their first word.
      const consumed = enterDestination(name)
      cur.fresh = false
      cur.star = false
      if (consumed) return
    }
    skipChars = 0
    if (name === 'bin') {
      const len = Math.min(Math.max(param ?? 0, 0), n - i)
      if (cur.sink === 'pict' && !(cur.pict?.oversize ?? true)) {
        for (let q = 0; q < len; q++) pictAppend(b[i + q]!)
      }
      i += len
      return
    }
    applyControl(name, param)
  }

  // --- finish ---------------------------------------------------------------------------

  // Unclosed groups: close whatever is open (pictures cut off mid-data are dropped).
  while (stack.length > 1) {
    const open = stack[stack.length - 1]!
    if (open.owns === 'pict') open.pict = undefined
    closeGroup()
  }
  flushPending()
  if (row) endRow()
  if (runs.length > 0) endParagraph()
  while (doc.blocks.length > 0) {
    const last = doc.blocks[doc.blocks.length - 1]!
    if (last.kind === 'p' && last.runs.length === 0 && !last.marker) doc.blocks.pop()
    else break
  }
  // Replace stray UTF-16 surrogates so the text is always well-formed.
  for (const block of doc.blocks) sanitizeBlock(block)
  return doc
}

function sanitizeRuns(runs: RtfRun[]): void {
  for (const r of runs) if (r.type === 'text') r.text = r.text.replace(LONE_SURROGATE, '\ufffd')
}

function sanitizeBlock(block: RtfBlock): void {
  if (block.kind === 'p') sanitizeRuns(block.runs)
  else for (const row of block.rows) for (const cell of row) for (const p of cell.blocks) sanitizeRuns(p.runs)
}

function latin1(bytes: Uint8Array, from: number, to: number): string {
  let s = ''
  for (let i = from; i < to; i++) s += String.fromCharCode(bytes[i]!)
  return s
}

function latin1Bytes(s: string): Uint8Array {
  const out = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xff
  return out
}
