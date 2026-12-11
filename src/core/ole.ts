/**
 * Helpers for peeking into OLE Compound File containers (legacy .xls/.doc/.ppt
 * and password-protected OOXML) without parsing the whole file.
 *
 * Stream names live in the directory as UTF-16LE. The directory is not
 * guaranteed to sit in the first few KB (larger files push it further out), so
 * we locate it from the header and scan the start of it, plus the first 8 KB.
 */

const OLE_SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]
const HEAD_SCAN = 8192
/** How many directory sectors to scan (each 128-byte entry is one stream). */
const DIR_SECTORS = 8
const DIR_SCAN_CAP = 64 * 1024

export function isOle(bytes: Uint8Array): boolean {
  if (bytes.length < OLE_SIGNATURE.length) return false
  return OLE_SIGNATURE.every((b, i) => bytes[i] === b)
}

/** Find `marker` encoded as UTF-16LE within bytes[start, end). */
function containsUtf16(bytes: Uint8Array, marker: string, start: number, end: number): boolean {
  const last = Math.min(end, bytes.length) - marker.length * 2
  const code0 = marker.charCodeAt(0)
  for (let i = start; i <= last; i++) {
    if (bytes[i] !== code0 || bytes[i + 1] !== 0) continue
    let hit = true
    for (let j = 1; j < marker.length; j++) {
      if (bytes[i + j * 2] !== marker.charCodeAt(j) || bytes[i + j * 2 + 1] !== 0) {
        hit = false
        break
      }
    }
    if (hit) return true
  }
  return false
}

/** Byte range of the start of the directory, or undefined when the header is malformed. */
function directoryRange(bytes: Uint8Array): [number, number] | undefined {
  if (bytes.length < 0x34) return undefined
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const shift = view.getUint16(0x1e, true)
  if (shift < 7 || shift > 16) return undefined // real files use 9 (512 B) or 12 (4 KB)
  const sector = view.getUint32(0x30, true)
  if (sector >= 0xfffffffa) return undefined // special values (free / end-of-chain / ...)
  const sectorSize = 2 ** shift
  // Multiply rather than shift: `(sector + 1) << shift` overflows int32.
  const start = (sector + 1) * sectorSize
  if (start >= bytes.length) return undefined
  return [start, Math.min(bytes.length, start + Math.min(DIR_SECTORS * sectorSize, DIR_SCAN_CAP))]
}

/**
 * True when an OLE stream named `name` appears in the real directory or in the
 * first 8 KB. Substring match on the UTF-16LE name (cheap, no chain walking).
 */
export function oleHasStream(bytes: Uint8Array, name: string): boolean {
  if (containsUtf16(bytes, name, 0, HEAD_SCAN)) return true
  const dir = directoryRange(bytes)
  return dir !== undefined && containsUtf16(bytes, name, dir[0], dir[1])
}

/**
 * True for a password-protected OOXML document (docx/xlsx/pptx): Office wraps
 * the encrypted zip in an OLE container with these two streams.
 */
export function isEncryptedOfficePackage(bytes: Uint8Array): boolean {
  return isOle(bytes) && oleHasStream(bytes, 'EncryptedPackage') && oleHasStream(bytes, 'EncryptionInfo')
}
