/**
 * Text decoding with encoding detection (no external dependencies).
 *
 *  1. A BOM decides: UTF-8, UTF-16LE or UTF-16BE (the BOM is stripped).
 *  2. Without a BOM, a clear NUL-byte pattern on one byte parity in the first
 *     few KB means UTF-16 (ASCII-only UTF-16 is *valid* UTF-8 full of NULs, so
 *     this runs before the UTF-8 attempt).
 *  3. Otherwise strict UTF-8 (native, fast).
 *  4. If that fails: keep UTF-8 (lenient, bad bytes -> U+FFFD) when the file
 *     is mostly valid, i.e. it has at least {@link UTF8_RATIO} times as many
 *     valid multi-byte characters as invalid bytes; else windows-1252, the
 *     usual encoding of legacy "Latin-1" files (a superset of ISO-8859-1).
 */

const NUL_SAMPLE = 4096
/** Valid multibyte chars needed per invalid byte to keep a file as UTF-8. */
const UTF8_RATIO = 4

/** UTF-16 byte order guessed from where NUL bytes cluster, or undefined. */
export function sniffUtf16(bytes: Uint8Array): 'utf-16le' | 'utf-16be' | undefined {
  const n = Math.min(bytes.length, NUL_SAMPLE) & ~1 // whole code units only
  let even = 0
  let odd = 0
  for (let i = 0; i < n; i += 2) {
    if (bytes[i] === 0) even++
    if (bytes[i + 1] === 0) odd++
  }
  const units = n / 2
  const [major, minor] = even > odd ? [even, odd] : [odd, even]
  // Clearly concentrated: at least 10% of units, and the other parity nearly clean.
  if (major < 2 || major < units * 0.1 || minor * 8 > major) return undefined
  // NULs on the odd (high) byte -> little endian.
  return odd > even ? 'utf-16le' : 'utf-16be'
}

// windows-1252 differs from ISO-8859-1 only in 0x80-0x9F. Some runtimes (Node)
// map the 'windows-1252' label to plain Latin-1, so apply the table ourselves.
const CP1252_HIGH =
  '\u20ac\u0081\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\u008d\u017d\u008f' +
  '\u0090\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\u009d\u017e\u0178'

export function decodeWindows1252(bytes: Uint8Array): string {
  const latin1 = new TextDecoder('latin1').decode(bytes)
  return latin1.replace(/[\u0080-\u009f]/g, (c) => CP1252_HIGH[c.charCodeAt(0) - 0x80]!)
}

function decodeWith(label: string, bytes: Uint8Array): string {
  return new TextDecoder(label, { fatal: false, ignoreBOM: true }).decode(bytes)
}

/** Decode bytes to a string, detecting UTF-8 / UTF-16 / windows-1252. */
export function decodeText(bytes: Uint8Array): string {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return decodeWith('utf-8', bytes.subarray(3))
  }
  if (bytes.length >= 2) {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) return decodeWith('utf-16le', bytes.subarray(2))
    if (bytes[0] === 0xfe && bytes[1] === 0xff) return decodeWith('utf-16be', bytes.subarray(2))
  }

  const utf16 = sniffUtf16(bytes)
  if (utf16) return decodeWith(utf16, bytes)

  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    /* invalid UTF-8 - decide between lenient UTF-8 and windows-1252 below */
  }

  const lenient = decodeWith('utf-8', bytes)
  let valid = 0 // non-ASCII chars that decoded from valid sequences
  let invalid = 0 // U+FFFD: one per invalid byte/sequence
  for (let i = 0; i < lenient.length; i++) {
    const c = lenient.charCodeAt(i)
    if (c === 0xfffd) invalid++
    else if (c > 0x7f) valid++
  }
  if (valid >= invalid * UTF8_RATIO) return lenient
  return decodeWindows1252(bytes)
}
