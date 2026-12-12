/**
 * Minimal OLE (Compound File) byte-array builder for tests. Only the header
 * fields and directory entries that detection reads are populated; it is not
 * a complete, spec-valid compound file.
 */
export interface OleFixtureOptions {
  /** Stream names to list in the directory (after the root entry). */
  streams: string[]
  /** Sector shift (9 = 512-byte sectors, 12 = 4096). Default 9. */
  shift?: number
  /** Sector index of the first directory sector. Default 0 (right after the header). */
  dirSector?: number
}

export const OLE_SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]

export function buildOle({ streams, shift = 9, dirSector = 0 }: OleFixtureOptions): Uint8Array<ArrayBuffer> {
  const sectorSize = 2 ** shift
  const dirOffset = (dirSector + 1) * sectorSize
  const names = ['Root Entry', ...streams]
  const total = dirOffset + Math.ceil((names.length * 128) / sectorSize) * sectorSize
  const out = new Uint8Array(total)
  const view = new DataView(out.buffer)
  out.set(OLE_SIGNATURE, 0)
  view.setUint16(0x1e, shift, true)
  view.setUint32(0x30, dirSector, true)
  names.forEach((name, i) => {
    const base = dirOffset + i * 128
    for (let c = 0; c < name.length; c++) view.setUint16(base + c * 2, name.charCodeAt(c), true)
    view.setUint16(base + 64, (name.length + 1) * 2, true)
    out[base + 66] = i === 0 ? 5 : 2
  })
  return out
}
