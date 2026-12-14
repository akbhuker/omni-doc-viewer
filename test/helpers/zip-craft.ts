import JSZip from 'jszip'

const enc = new TextEncoder()

/** Raw deflate bytes for `size` zero bytes (a bomb: ~1000:1) or for the given content. */
export async function rawDeflate(content: number | Uint8Array): Promise<Uint8Array> {
  const data = typeof content === 'number' ? new Uint8Array(content) : content
  const zip = new JSZip().file('x', data, { compression: 'DEFLATE', compressionOptions: { level: 1 } })
  const out = await zip.generateAsync({ type: 'uint8array' })
  const dv = new DataView(out.buffer, out.byteOffset, out.length)
  const start = 30 + dv.getUint16(26, true) + dv.getUint16(28, true)
  return out.slice(start, start + dv.getUint32(18, true))
}

/** One archive member, with every header field that the central directory and the local header repeat. */
export interface CraftEntry {
  name: string
  /** The bytes stored after the local header (compressed data for method 8). */
  data: Uint8Array
  /** Real or claimed uncompressed size (used for both headers unless overridden). */
  size: number
  /** Method, flags and sizes written to the CENTRAL directory (defaults: 8 / 0 / data.length / size). */
  method?: number
  flags?: number
  csize?: number
  usize?: number
  extra?: Uint8Array
  /** Overrides for the LOCAL header (default: same as the central values). */
  local?: { method?: number; flags?: number; csize?: number; usize?: number; name?: string; extra?: Uint8Array }
}

export interface CraftOptions {
  /** Bytes before the first local header. Offsets stay relative to the first header, like a self-extractor stub. */
  prefix?: Uint8Array
  /** Bytes after the end-of-central-directory record. */
  trailing?: Uint8Array
  /** Override the end record's "entries on this disk" / "total entries". */
  eocdOnDisk?: number
  eocdTotal?: number
  /** Extra bytes between the last central record and the end record. */
  gap?: Uint8Array
}

/** Build a zip by hand so that tests can make the headers disagree with each other. */
export function craftZip(entries: CraftEntry[], options: CraftOptions = {}): Uint8Array {
  const parts: Uint8Array[] = []
  const central: Uint8Array[] = []
  let offset = 0
  const push = (b: Uint8Array) => {
    parts.push(b)
    offset += b.length
  }
  for (const e of entries) {
    const name = enc.encode(e.name)
    const l = e.local ?? {}
    const lname = enc.encode(l.name ?? e.name)
    const lextra = l.extra ?? e.extra ?? new Uint8Array(0)
    const method = e.method ?? 8
    const flags = e.flags ?? 0
    const csize = e.csize ?? e.data.length
    const usize = e.usize ?? e.size
    const header = new Uint8Array(30 + lname.length + lextra.length)
    const dv = new DataView(header.buffer)
    dv.setUint32(0, 0x04034b50, true)
    dv.setUint16(4, 20, true)
    dv.setUint16(6, l.flags ?? flags, true)
    dv.setUint16(8, l.method ?? method, true)
    dv.setUint32(18, l.csize ?? csize, true)
    dv.setUint32(22, l.usize ?? usize, true)
    dv.setUint16(26, lname.length, true)
    dv.setUint16(28, lextra.length, true)
    header.set(lname, 30)
    header.set(lextra, 30 + lname.length)
    const at = offset
    push(header)
    push(e.data)

    const extra = e.extra ?? new Uint8Array(0)
    const rec = new Uint8Array(46 + name.length + extra.length)
    const cv = new DataView(rec.buffer)
    cv.setUint32(0, 0x02014b50, true)
    cv.setUint16(4, 20, true)
    cv.setUint16(6, 20, true)
    cv.setUint16(8, flags, true)
    cv.setUint16(10, method, true)
    cv.setUint32(20, csize, true)
    cv.setUint32(24, usize, true)
    cv.setUint16(28, name.length, true)
    cv.setUint16(30, extra.length, true)
    cv.setUint32(42, at, true)
    rec.set(name, 46)
    rec.set(extra, 46 + name.length)
    central.push(rec)
  }
  const cdOffset = offset
  for (const r of central) push(r)
  const cdSize = offset - cdOffset
  if (options.gap) push(options.gap)
  const end = new Uint8Array(22)
  const ev = new DataView(end.buffer)
  ev.setUint32(0, 0x06054b50, true)
  ev.setUint16(8, options.eocdOnDisk ?? entries.length, true)
  ev.setUint16(10, options.eocdTotal ?? entries.length, true)
  ev.setUint32(12, cdSize, true)
  ev.setUint32(16, cdOffset, true)
  push(end)
  const body = new Uint8Array(offset)
  let at = 0
  for (const p of parts) {
    body.set(p, at)
    at += p.length
  }
  const prefix = options.prefix ?? new Uint8Array(0)
  const trailing = options.trailing ?? new Uint8Array(0)
  const out = new Uint8Array(prefix.length + body.length + trailing.length)
  out.set(prefix)
  out.set(body, prefix.length)
  out.set(trailing, prefix.length + body.length)
  return out
}

/** A tiny honest stored member, so a crafted archive has an ordinary neighbour. */
export const stored = (name: string, text: string): CraftEntry => {
  const data = enc.encode(text)
  return { name, data, size: data.length, method: 0 }
}
