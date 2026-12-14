import { RenderError, type AnyDocType, type ArchiveLimits } from './types'

/**
 * Engine-agnostic zip-bomb pre-check for the OOXML / OpenDocument formats (.docx, .pptx, .xlsx, ...).
 *
 * The engines that unpack those files (docx-preview and our PPTX code via JSZip, SheetJS via its own
 * CFB/inflate) put no real cap on how much they inflate, and the sizes written in a zip's headers are
 * chosen by whoever made the file. So before an engine sees the bytes, this module
 *  1. walks the central directory itself, with every number bounds-checked (entry count, name lengths,
 *     offsets inside the file, no ZIP64, no overlapping entries) and refuses a malformed directory,
 *  2. inflates every entry just to COUNT the bytes it really produces (nothing is kept), stopping the
 *     moment the real total, an entry's real compression ratio, or the entry count is out of bounds.
 *
 * Declared sizes are only ever used to refuse early, never to accept. Non-zip input (legacy OLE `.xls`,
 * CSV, flat XML, ...) is skipped: a spreadsheet must start with "PK" to be read as a zip (as SheetJS does), and any other
 * input without an end-of-central-directory record is not an archive.
 */

export const DEFAULT_MAX_UNCOMPRESSED_BYTES = 1024 * 1024 * 1024
export const DEFAULT_MAX_COMPRESSION_RATIO = 200
/** An entry's ratio is only judged once it has produced this much (small, very repetitive parts are normal). */
const RATIO_FLOOR = 10_000_000
const MAX_ENTRIES = 20_000
const MAX_NAME_LENGTH = 2048

const SIG_LOCAL = 0x04034b50
const SIG_CENTRAL = 0x02014b50
const SIG_EOCD = 0x06054b50
const EOCD_MIN = 22
const ZIP64_MARK = 0xffffffff
const CHUNK = 1 << 20
const FLAG_ENCRYPTED = 0x2041
const FLAG_DESCRIPTOR = 0x0008
/** Flag bits the local and central headers must agree on: encryption, the data descriptor, a masked header. */
const FLAG_MASK = 0x2049

const isOle = (b: Uint8Array): boolean => b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0

export interface ZipEntryInfo {
  /** Name as stored (capped; for messages only). */
  name: string
  method: number
  encrypted: boolean
  /** Sizes as DECLARED by the headers. Never trusted. */
  compressedSize: number
  uncompressedSize: number
  /** Where the entry's local header starts, and where its compressed bytes start / end in the file. */
  headerStart: number
  dataStart: number
  dataEnd: number
}

export interface ZipDirectory {
  entries: ZipEntryInfo[]
}

type Refusal = { kind: 'invalid' | 'too-large'; reason: string; message: string }

class DirectoryError extends Error {
  constructor(readonly refusal: Refusal) {
    super(refusal.message)
  }
}

const invalidDir = (message: string): DirectoryError =>
  new DirectoryError({ kind: 'invalid', reason: 'malformed', message })
const zip64 = (): DirectoryError =>
  new DirectoryError({
    kind: 'too-large',
    reason: 'zip64',
    message: 'uses ZIP64 extensions (it holds files of 4 GB or more, or tens of thousands of them)',
  })

/** True when a TLV extra-field block holds a ZIP64 record (id 0x0001), which SheetJS lets override the sizes. */
function hasZip64Extra(dv: DataView, start: number, end: number): boolean {
  for (let p = start; p + 4 <= end; ) {
    if (dv.getUint16(p, true) === 1) return true
    p += 4 + dv.getUint16(p + 2, true)
  }
  return false
}

/**
 * Parse the central directory of a zip, and cross-check every entry against its local header.
 *
 * The three engines read a zip differently (SheetJS takes the method, flags and sizes from the LOCAL header and
 * inflates to the end of the stream whatever the central directory says; JSZip trusts the central directory
 * and searches the whole file for the end record; both look at different "entry count" fields), so the only
 * archives measured here are ones where every reading agrees: no data before or after the archive other than
 * a comment, one central record per counted entry ending exactly at the end record, and local headers that
 * repeat the central method, flags, name and sizes.
 *
 * Returns `undefined` when the bytes are not a zip at all (no end-of-central-directory record anywhere).
 * Throws a {@link DirectoryError} for a zip that is malformed, uses ZIP64, or lists too many entries.
 */
export function readZipDirectory(bytes: Uint8Array, maxEntries = MAX_ENTRIES): ZipDirectory | undefined {
  const len = bytes.length
  if (len < EOCD_MIN || isOle(bytes)) return undefined
  const dv = new DataView(bytes.buffer, bytes.byteOffset, len)

  // The last end-of-central-directory signature anywhere in the file, searched from the final 4 bytes as
  // JSZip and SheetJS do (no 64 KB window, which a long tail could hide the real record behind). Then the
  // record must be complete and end the file exactly (its comment included): a truncated last signature or
  // anything after the record would let an engine pick a different record than this guard.
  let eocd = -1
  for (let i = len - 4; i >= 0; i--) {
    if (bytes[i] === 0x50 && dv.getUint32(i, true) === SIG_EOCD) {
      eocd = i
      break
    }
  }
  if (eocd < 0) return undefined
  if (eocd + EOCD_MIN > len) throw invalidDir('ends with a truncated end-of-archive record')
  if (eocd + EOCD_MIN + dv.getUint16(eocd + 20, true) !== len) throw invalidDir('has data after its end-of-archive record')

  const disk = dv.getUint16(eocd + 4, true)
  const cdDisk = dv.getUint16(eocd + 6, true)
  const onDisk = dv.getUint16(eocd + 8, true)
  const total = dv.getUint16(eocd + 10, true)
  const cdSize = dv.getUint32(eocd + 12, true)
  const cdOffset = dv.getUint32(eocd + 16, true)
  if (onDisk === 0xffff || total === 0xffff || cdSize === ZIP64_MARK || cdOffset === ZIP64_MARK) throw zip64()
  if (disk !== 0 || cdDisk !== 0) throw invalidDir('is split over several disks')
  if (onDisk !== total) throw invalidDir('has an end record whose entry counts disagree')
  if (total > maxEntries) throw new DirectoryError({ kind: 'too-large', reason: 'entries', message: `lists ${total.toLocaleString('en-US')} files` })
  // Office files have nothing in front of the first entry. Engines disagree about how to read an archive with
  // data before it (JSZip shifts every offset, SheetJS does not), so such files are refused outright.
  const cdStart = eocd - cdSize
  if (cdStart < 0 || cdStart !== cdOffset) throw invalidDir('has data before the archive, or a central directory that is not where its end record says')

  const entries: ZipEntryInfo[] = []
  let pos = cdStart
  for (let n = 0; n < total; n++) {
    if (pos + 46 > eocd || dv.getUint32(pos, true) !== SIG_CENTRAL) throw invalidDir('has fewer central directory records than its end record counts')
    const flags = dv.getUint16(pos + 8, true)
    const method = dv.getUint16(pos + 10, true)
    const compressedSize = dv.getUint32(pos + 20, true)
    const uncompressedSize = dv.getUint32(pos + 24, true)
    const nameLen = dv.getUint16(pos + 28, true)
    const extraLen = dv.getUint16(pos + 30, true)
    const commentLen = dv.getUint16(pos + 32, true)
    const diskStart = dv.getUint16(pos + 34, true)
    const local = dv.getUint32(pos + 42, true)
    const next = pos + 46 + nameLen + extraLen + commentLen
    if (next > eocd) throw invalidDir('has a truncated central directory')
    if (compressedSize === ZIP64_MARK || uncompressedSize === ZIP64_MARK || local === ZIP64_MARK) throw zip64()
    if (diskStart !== 0) throw invalidDir('is split over several disks')
    if (nameLen > MAX_NAME_LENGTH) throw invalidDir('has a file name that is absurdly long')
    if (hasZip64Extra(dv, pos + 46 + nameLen, pos + 46 + nameLen + extraLen)) throw zip64()

    if (local + 30 > cdStart || dv.getUint32(local, true) !== SIG_LOCAL) throw invalidDir('has a file entry that points outside the archive')
    const lflags = dv.getUint16(local + 6, true)
    const lmethod = dv.getUint16(local + 8, true)
    const lcsize = dv.getUint32(local + 18, true)
    const lusize = dv.getUint32(local + 22, true)
    const lname = dv.getUint16(local + 26, true)
    const lextra = dv.getUint16(local + 28, true)
    const dataStart = local + 30 + lname + lextra
    if (dataStart > cdStart) throw invalidDir('has a file entry that points outside the archive')
    const mismatch = (what: string) => invalidDir(`has a file entry whose local header disagrees with the central directory (${what})`)
    if (lmethod !== method) throw mismatch('compression method')
    if ((lflags & FLAG_MASK) !== (flags & FLAG_MASK)) throw mismatch('flags')
    if (lname !== nameLen) throw mismatch('name')
    for (let i = 0; i < nameLen; i++) if (bytes[local + 30 + i] !== bytes[pos + 46 + i]) throw mismatch('name')
    if (flags & FLAG_DESCRIPTOR) {
      // Sizes may be left to the data descriptor (0 here), but never be something else.
      if ((lcsize !== 0 && lcsize !== compressedSize) || (lusize !== 0 && lusize !== uncompressedSize)) throw mismatch('sizes')
    } else if (lcsize !== compressedSize || lusize !== uncompressedSize) throw mismatch('sizes')
    if (hasZip64Extra(dv, local + 30 + lname, dataStart)) throw zip64()
    if (method === 0 && compressedSize !== uncompressedSize) throw mismatch('stored size')
    const dataEnd = dataStart + compressedSize
    if (dataEnd > cdStart) throw invalidDir('has a file entry whose data runs past the end of the archive (truncated?)')
    entries.push({
      name: new TextDecoder('utf-8').decode(bytes.subarray(pos + 46, pos + 46 + Math.min(nameLen, 120))),
      method,
      encrypted: (flags & FLAG_ENCRYPTED) !== 0,
      compressedSize,
      uncompressedSize,
      headerStart: local,
      dataStart,
      dataEnd,
    })
    pos = next
  }
  if (pos !== eocd) throw invalidDir('has more central directory records than its end record counts, or stray bytes before it')

  // Entries that share bytes are how "overlapping" bombs reuse one compressed stream many times.
  const byStart = [...entries].sort((x, y) => x.headerStart - y.headerStart)
  for (let k = 1; k < byStart.length; k++) {
    if (byStart[k]!.headerStart < byStart[k - 1]!.dataEnd) throw invalidDir('has file entries that overlap each other')
  }
  return { entries }
}

/** 'done': the stream ended exactly at the end of the data. 'stopped': the caller asked to stop. 'bad': damaged, short, or followed by extra bytes. */
type Outcome = 'done' | 'stopped' | 'bad'
/** Inflates `data`, calling `onBytes(n)` per output chunk; `onBytes` returns `false` to stop. */
type Inflater = (data: Uint8Array, onBytes: (n: number) => boolean) => Promise<Outcome>

/**
 * The browser's native inflater (fast, off the JS heap). Whether it reports bytes after the end of the stream
 * or a stream that stops early as an error differs between platforms, so it is only used once
 * {@link nativeIsStrict} has checked that.
 */
const inflateNative: Inflater = async (data, onBytes) => {
  let at = 0
  const source = new ReadableStream<BufferSource>({
    pull(controller) {
      if (at >= data.length) controller.close()
      else controller.enqueue(data.subarray(at, (at += CHUNK)) as Uint8Array<ArrayBuffer>)
    },
  })
  const reader = source.pipeThrough(new DecompressionStream('deflate-raw')).getReader()
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return 'done'
      if (!onBytes(value.byteLength)) {
        await reader.cancel().catch(() => undefined)
        return 'stopped'
      }
    }
  } catch {
    return 'bad'
  }
}

let strictNative: Promise<boolean> | undefined
/** Does `DecompressionStream('deflate-raw')` exist and reject trailing bytes and truncated streams? Checked once. */
export function nativeIsStrict(): Promise<boolean> {
  strictNative ??= (async () => {
    try {
      if (typeof DecompressionStream !== 'function' || typeof ReadableStream !== 'function') return false
      const none = () => true
      const run = (b: number[]) => inflateNative(Uint8Array.from(b), none)
      return (
        (await run([0x01, 0x00, 0x00, 0xff, 0xff])) === 'done' && // an empty final stored block
        (await run([0x01, 0x00, 0x00, 0xff, 0xff, 0x00])) === 'bad' && // ... plus a stray byte
        (await run([0x00, 0x05, 0x00, 0xfa, 0xff, 0x61])) === 'bad' // a block cut short
      )
    } catch {
      return false
    }
  })()
  return strictNative
}

const LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258]
const LEN_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0]
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577]
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13]
const CL_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15]

/** A Huffman decoding table: index with the next `bits` input bits; an entry is `symbol << 4 | codeLength`, 0 = no such code. */
interface Huffman {
  table: Uint16Array
  bits: number
}

function buildHuffman(lengths: Uint8Array, count: number): Huffman | undefined {
  const perLength = new Uint16Array(16)
  let bits = 0
  for (let i = 0; i < count; i++) {
    const l = lengths[i]!
    perLength[l]!++
    if (l > bits) bits = l
  }
  perLength[0] = 0
  let left = 1
  for (let l = 1; l < 16; l++) {
    left = (left << 1) - perLength[l]!
    if (left < 0) return undefined // over-subscribed
  }
  const next = new Uint16Array(16)
  for (let l = 1, code = 0; l < 16; l++) {
    code = (code + perLength[l - 1]!) << 1
    next[l] = code
  }
  const table = new Uint16Array(1 << bits)
  for (let sym = 0; sym < count; sym++) {
    const l = lengths[sym]!
    if (!l) continue
    let code = next[l]!++
    let rev = 0
    for (let k = 0; k < l; k++, code >>= 1) rev = (rev << 1) | (code & 1)
    for (let j = rev; j < table.length; j += 1 << l) table[j] = (sym << 4) | l
  }
  return { table, bits }
}

let fixedTables: { lit: Huffman; dist: Huffman } | undefined
function fixedHuffman(): { lit: Huffman; dist: Huffman } {
  if (!fixedTables) {
    const l = new Uint8Array(288)
    l.fill(8, 0, 144).fill(9, 144, 256).fill(7, 256, 280).fill(8, 280, 288)
    fixedTables = { lit: buildHuffman(l, 288)!, dist: buildHuffman(new Uint8Array(30).fill(5), 30)! }
  }
  return fixedTables
}

const yieldToEventLoop = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

/**
 * A deflate decoder that keeps no output: it only has to know how many bytes the stream produces and where it
 * ends, and neither depends on the decoded content. Used where the native stream is missing or lax. Exact by
 * construction: the stream must use up every input byte, no more and no fewer.
 */
const inflateCounting: Inflater = async (data, onBytes) => {
  const len = data.length
  let pos = 0
  let bitBuf = 0
  let bitCnt = 0
  let out = 0
  let reported = 0
  let slices = 0
  const need = (n: number): void => {
    while (bitCnt < n) {
      bitBuf |= (pos < len ? data[pos]! : 0) << bitCnt
      pos++
      bitCnt += 8
    }
  }
  const take = (n: number): number => {
    need(n)
    const v = bitBuf & ((1 << n) - 1)
    bitBuf >>>= n
    bitCnt -= n
    return v
  }
  const report = async (force: boolean): Promise<boolean> => {
    if (!force && out - reported < 65536) return true
    const n = out - reported
    reported = out
    if (n > 0 && !onBytes(n)) return false
    if (++slices % 128 === 0) await yieldToEventLoop()
    return true
  }

  let last = 0
  while (!last) {
    last = take(1)
    const type = take(2)
    if (type === 0) {
      const drop = bitCnt & 7
      bitBuf >>>= drop
      bitCnt -= drop
      const size = take(16)
      if ((size ^ 0xffff) !== take(16)) return 'bad'
      pos -= bitCnt >> 3 // hand the whole bytes still in the buffer back
      bitBuf = 0
      bitCnt = 0
      if (pos + size > len) return 'bad'
      pos += size
      out += size
      if (!(await report(false))) return 'stopped'
      continue
    }
    if (type === 3) return 'bad'
    let lit: Huffman
    let dist: Huffman
    if (type === 1) ({ lit, dist } = fixedHuffman())
    else {
      const hlit = take(5) + 257
      const hdist = take(5) + 1
      const hclen = take(4) + 4
      if (hlit > 286 || hdist > 30) return 'bad'
      const cl = new Uint8Array(19)
      for (let i = 0; i < hclen; i++) cl[CL_ORDER[i]!] = take(3)
      const clTable = buildHuffman(cl, 19)
      if (!clTable) return 'bad'
      const lengths = new Uint8Array(hlit + hdist)
      for (let i = 0; i < lengths.length; ) {
        need(clTable.bits)
        const e = clTable.table[bitBuf & ((1 << clTable.bits) - 1)]!
        if (!e) return 'bad'
        bitBuf >>>= e & 15
        bitCnt -= e & 15
        const sym = e >>> 4
        if (sym < 16) lengths[i++] = sym
        else {
          let repeat: number
          let value = 0
          if (sym === 16) {
            if (i === 0) return 'bad'
            value = lengths[i - 1]!
            repeat = 3 + take(2)
          } else repeat = sym === 17 ? 3 + take(3) : 11 + take(7)
          if (i + repeat > lengths.length) return 'bad'
          while (repeat--) lengths[i++] = value
        }
      }
      if (!lengths[256]) return 'bad' // no end-of-block code
      const l = buildHuffman(lengths.subarray(0, hlit), hlit)
      const d = buildHuffman(lengths.subarray(hlit), hdist)
      if (!l || !d) return 'bad'
      lit = l
      dist = d
    }
    const litMask = (1 << lit.bits) - 1
    const distMask = (1 << dist.bits) - 1
    for (;;) {
      if (pos > len + 4) return 'bad' // reading zeros past the end
      need(lit.bits)
      const e = lit.table[bitBuf & litMask]!
      if (!e) return 'bad'
      bitBuf >>>= e & 15
      bitCnt -= e & 15
      let sym = e >>> 4
      if (sym < 256) {
        out++
        continue
      }
      if (sym === 256) break
      sym -= 257
      if (sym >= 29) return 'bad'
      const length = LEN_BASE[sym]! + take(LEN_EXTRA[sym]!)
      need(dist.bits)
      const de = dist.table[bitBuf & distMask]!
      if (!de) return 'bad'
      bitBuf >>>= de & 15
      bitCnt -= de & 15
      const ds = de >>> 4
      if (ds >= 30) return 'bad'
      const distance = DIST_BASE[ds]! + take(DIST_EXTRA[ds]!)
      if (distance > out) return 'bad' // reaches back before the start
      out += length
      if (out - reported >= 65536 && !(await report(false))) return 'stopped'
    }
    if (!(await report(false))) return 'stopped'
  }
  if (!(await report(true))) return 'stopped'
  return pos - (bitCnt >> 3) === len ? 'done' : 'bad'
}

export interface ArchiveCheckOptions {
  signal?: AbortSignal
  /** Force an inflater (tests). By default the native one when the browser has it and it is strict, else the JS one. */
  inflater?: 'native' | 'js'
  /** Overrides, for tests that can't afford 10 MB bombs. */
  ratioFloor?: number
  maxEntries?: number
}

export interface ArchiveCheckResult {
  /** Entries examined. */
  entries: number
  /** Bytes really produced by inflating (stored entries count their size). */
  inflated: number
}

const formatBytes = (n: number): string => {
  if (n >= 1024 ** 3) return `${+(n / 1024 ** 3).toFixed(1)} GB`
  if (n >= 1024 ** 2) return `${+(n / 1024 ** 2).toFixed(1)} MB`
  if (n >= 1024) return `${Math.round(n / 1024)} KB`
  return `${n} bytes`
}

const label = (format: AnyDocType): string => String(format).toUpperCase()

function tooLarge(format: AnyDocType, reason: string, message: string, inflated: number, limit: number, entry?: string): RenderError {
  return new RenderError(`This ${label(format)} file ${message}, so it can't be opened safely in the browser.`, 'ARCHIVE_TOO_LARGE', format, {
    inflated,
    limit,
    reason,
    ...(entry === undefined ? {} : { entry }),
  })
}

/**
 * Refuse zip bombs and malformed archives before a rendering engine unpacks them.
 *
 * @returns what was examined, or `undefined` when `bytes` isn't a zip (nothing to check; the engine
 *   reports its own error, or - for `.xls`, CSV, flat XML - reads it without a zip).
 * @throws {RenderError} `ARCHIVE_TOO_LARGE` (a limit was exceeded) or `ARCHIVE_INVALID` (malformed directory)
 */
export async function assertArchiveSafe(
  bytes: Uint8Array,
  format: AnyDocType,
  limits?: ArchiveLimits,
  options: ArchiveCheckOptions = {},
): Promise<ArchiveCheckResult | undefined> {
  const maxTotal = limits?.maxUncompressedBytes ?? DEFAULT_MAX_UNCOMPRESSED_BYTES
  const maxRatio = limits?.maxCompressionRatio ?? DEFAULT_MAX_COMPRESSION_RATIO
  const floor = options.ratioFloor ?? RATIO_FLOOR
  const maxEntries = options.maxEntries ?? MAX_ENTRIES
  const { signal } = options
  // SheetJS only reads a spreadsheet as a zip when it starts with "PK"; anything else (CSV, flat XML, OLE) is no archive.
  if (format === 'xlsx' && (bytes[0] !== 0x50 || bytes[1] !== 0x4b)) return undefined

  let dir: ZipDirectory | undefined
  try {
    dir = readZipDirectory(bytes, maxEntries)
  } catch (e) {
    if (!(e instanceof DirectoryError)) throw e
    const r = e.refusal
    if (r.kind === 'invalid') {
      throw new RenderError(`This ${label(format)} file ${r.message}, so it can't be opened safely in the browser.`, 'ARCHIVE_INVALID', format, { reason: r.reason })
    }
    throw tooLarge(format, r.reason, r.message, 0, r.reason === 'entries' ? maxEntries : maxTotal)
  }
  if (!dir) return undefined

  // Declared sizes can only refuse early (they are the archive author's word).
  let declared = 0
  for (const e of dir.entries) {
    declared += e.uncompressedSize
    if (declared > maxTotal) throw tooLarge(format, 'total', `claims to unpack to more than ${formatBytes(maxTotal)}`, declared, maxTotal)
    if (e.uncompressedSize > floor && e.uncompressedSize / Math.max(e.compressedSize, 1) > maxRatio) {
      throw tooLarge(format, 'ratio', `holds a part that claims to unpack ${Math.round(e.uncompressedSize / Math.max(e.compressedSize, 1)).toLocaleString('en-US')} times larger than it is stored (limit ${maxRatio})`, e.uncompressedSize, maxRatio, e.name)
    }
  }

  let inflate: Inflater | undefined
  let inflated = 0
  for (const e of dir.entries) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
    if (e.method !== 8 || e.encrypted) {
      // Stored (or a method no engine here can read): what the engines would read is the data itself.
      inflated += e.compressedSize
      if (inflated > maxTotal) throw tooLarge(format, 'total', `unpacks to more than ${formatBytes(maxTotal)}`, inflated, maxTotal)
      continue
    }
    inflate ??= options.inflater === 'js' ? inflateCounting : options.inflater === 'native' || (await nativeIsStrict()) ? inflateNative : inflateCounting
    let out = 0
    let refusal: RenderError | undefined
    const comp = Math.max(e.compressedSize, 1)
    // Exactly the bytes the central directory assigns to the entry, which must be one whole deflate stream: an
    // engine that ignores the sizes (SheetJS inflates to the end of the stream) then reads the same thing.
    const outcome = await inflate(bytes.subarray(e.dataStart, e.dataEnd), (n) => {
      out += n
      inflated += n
      if (inflated > maxTotal) {
        refusal = tooLarge(format, 'total', `unpacks to more than ${formatBytes(maxTotal)}`, inflated, maxTotal)
      } else if (out > floor && out / comp > maxRatio) {
        refusal = tooLarge(format, 'ratio', `holds a part that unpacks more than ${maxRatio} times larger than it is stored`, out, maxRatio, e.name)
      } else return !signal?.aborted
      return false
    })
    if (refusal) throw refusal
    if (outcome === 'bad') {
      throw new RenderError(
        `This ${label(format)} file has a part whose compressed data is damaged, stops early or has extra bytes after it, so it can't be opened safely in the browser.`,
        'ARCHIVE_INVALID',
        format,
        { reason: 'deflate', entry: e.name },
      )
    }
  }
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
  return { entries: dir.entries.length, inflated }
}
