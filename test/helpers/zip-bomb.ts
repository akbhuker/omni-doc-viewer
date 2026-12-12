import JSZip from 'jszip'

/** Replace (or add) `path` in a zip with `size` zero bytes, deflated at level 1 (a classic bomb). */
export async function withZeroEntry(zipBytes: Uint8Array, path: string, size: number, content?: Uint8Array): Promise<Uint8Array> {
  const zip = await JSZip.loadAsync(zipBytes)
  zip.file(path, content ?? new Uint8Array(size), { compression: 'DEFLATE', compressionOptions: { level: 1 } })
  return zip.generateAsync({ type: 'uint8array' })
}

/**
 * Make the zip headers lie about an entry's uncompressed size (local header and
 * central directory), the way a hostile archive would.
 */
export function lieAboutSize(zipBytes: Uint8Array, path: string, fakeSize: number): Uint8Array {
  const out = zipBytes.slice()
  const dv = new DataView(out.buffer)
  const name = new TextEncoder().encode(path)
  const matches = (at: number, nameLen: number) =>
    nameLen === name.length && name.every((b, i) => out[at + i] === b)
  let patched = 0
  for (let i = 0; i + 46 < out.length; i++) {
    if (dv.getUint32(i, true) === 0x04034b50 && matches(i + 30, dv.getUint16(i + 26, true))) {
      dv.setUint32(i + 22, fakeSize, true)
      patched++
    } else if (dv.getUint32(i, true) === 0x02014b50 && matches(i + 46, dv.getUint16(i + 28, true))) {
      dv.setUint32(i + 24, fakeSize, true)
      patched++
    }
  }
  if (patched < 2) throw new Error(`entry ${path} not found in zip headers`)
  return out
}
