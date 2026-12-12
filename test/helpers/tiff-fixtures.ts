/**
 * A tiny TIFF writer for tests (classic TIFF, strips, no external deps).
 * Runs in Node and in the browser. Pixels are solid fills so tests can sample
 * a canvas and know exactly which colour a page must show.
 */
export interface TiffPageSpec {
  width: number
  height: number
  /** 'rgb' (default), 'gray', 'bilevel' (white-is-zero, fax style) or 'cmyk'. */
  mode?: 'rgb' | 'gray' | 'bilevel' | 'cmyk'
  /** rgb: [r,g,b]; gray: [v]; bilevel: [0|1] (1 = black); cmyk: [c,m,y,k] (0..255). */
  fill?: number[]
  xres?: number
  yres?: number
  /** ResolutionUnit: 1 none, 2 inch, 3 cm. */
  resUnit?: number
  /** NewSubfileType bit field (1 = reduced-resolution thumbnail). */
  subfileType?: number
  orientation?: number
  /** 1 = none (default), 32773 = PackBits. */
  compression?: 1 | 32773
  /** Extra raw IFD entries: [tag, type, count, value] (value written inline, must fit 4 bytes). */
  extra?: Array<[number, number, number, number]>
}

export interface TiffOptions {
  bigEndian?: boolean
}

function packBits(data: Uint8Array): Uint8Array {
  const out: number[] = []
  for (let i = 0; i < data.length; i += 128) {
    const n = Math.min(128, data.length - i)
    out.push(n - 1)
    for (let j = 0; j < n; j++) out.push(data[i + j]!)
  }
  return Uint8Array.from(out)
}

function pixelData(p: TiffPageSpec): { data: Uint8Array; bps: number[]; spp: number; photo: number } {
  const mode = p.mode ?? 'rgb'
  const { width: w, height: h } = p
  if (mode === 'bilevel') {
    const rowBytes = Math.ceil(w / 8)
    const data = new Uint8Array(rowBytes * h)
    const black = (p.fill?.[0] ?? 0) === 1
    // WhiteIsZero: bit 1 = black.
    if (black) data.fill(0xff)
    return { data, bps: [1], spp: 1, photo: 0 }
  }
  const spp = mode === 'gray' ? 1 : mode === 'cmyk' ? 4 : 3
  const data = new Uint8Array(w * h * spp)
  const fill = p.fill ?? (mode === 'gray' ? [128] : mode === 'cmyk' ? [0, 0, 0, 0] : [255, 0, 0])
  for (let i = 0; i < w * h; i++) for (let c = 0; c < spp; c++) data[i * spp + c] = fill[c] ?? 0
  return { data, bps: new Array(spp).fill(8), spp, photo: mode === 'gray' ? 1 : mode === 'cmyk' ? 5 : 2 }
}

export function makeTiff(pages: TiffPageSpec[], opts: TiffOptions = {}): Uint8Array {
  const le = !opts.bigEndian
  const chunks: Uint8Array[] = []
  let pos = 8
  const push = (b: Uint8Array) => {
    chunks.push(b)
    pos += b.length
    if (pos & 1) {
      chunks.push(new Uint8Array(1))
      pos += 1
    }
  }
  const header = new Uint8Array(8)
  const hv = new DataView(header.buffer)
  header[0] = header[1] = le ? 0x49 : 0x4d
  hv.setUint16(2, 42, le)
  chunks.push(header)

  const ifdOffsets: number[] = []
  const nextPtrPositions: number[] = []
  for (const p of pages) {
    const px = pixelData(p)
    const comp = p.compression ?? 1
    const strip = comp === 32773 ? packBits(px.data) : px.data
    const dataOffset = pos
    push(strip)

    type Entry = { tag: number; type: number; count: number; values: number[] }
    const entries: Entry[] = [
      { tag: 254, type: 4, count: 1, values: [p.subfileType ?? 0] },
      { tag: 256, type: 4, count: 1, values: [p.width] },
      { tag: 257, type: 4, count: 1, values: [p.height] },
      { tag: 258, type: 3, count: px.bps.length, values: px.bps },
      { tag: 259, type: 3, count: 1, values: [comp] },
      { tag: 262, type: 3, count: 1, values: [px.photo] },
      { tag: 273, type: 4, count: 1, values: [dataOffset] },
      { tag: 277, type: 3, count: 1, values: [px.spp] },
      { tag: 278, type: 4, count: 1, values: [p.height] },
      { tag: 279, type: 4, count: 1, values: [strip.length] },
    ]
    if (p.xres !== undefined) entries.push({ tag: 282, type: 5, count: 1, values: [p.xres, 1] })
    if (p.yres !== undefined) entries.push({ tag: 283, type: 5, count: 1, values: [p.yres, 1] })
    if (p.resUnit !== undefined) entries.push({ tag: 296, type: 3, count: 1, values: [p.resUnit] })
    if (p.orientation !== undefined) entries.push({ tag: 274, type: 3, count: 1, values: [p.orientation] })
    if (px.photo === 5) entries.push({ tag: 332, type: 3, count: 1, values: [1] })
    for (const [tag, type, count, value] of p.extra ?? []) entries.push({ tag, type, count, values: [value] })
    entries.sort((a, b) => a.tag - b.tag)

    const ifdOffset = pos
    const extraStart = ifdOffset + 2 + entries.length * 12 + 4
    const sizeOf = (t: number) => ({ 1: 1, 2: 1, 3: 2, 4: 4, 5: 8 })[t as 1] ?? 4
    let extraLen = 0
    for (const e of entries) {
      const bytes = sizeOf(e.type) * e.count
      if (bytes > 4) extraLen += bytes + (bytes & 1)
    }
    const buf = new Uint8Array(2 + entries.length * 12 + 4 + extraLen)
    const v = new DataView(buf.buffer)
    v.setUint16(0, entries.length, le)
    let extraPos = extraStart - ifdOffset
    entries.forEach((e, i) => {
      const o = 2 + i * 12
      v.setUint16(o, e.tag, le)
      v.setUint16(o + 2, e.type, le)
      v.setUint32(o + 4, e.count, le)
      const bytes = sizeOf(e.type) * e.count
      const write = (at: number) => {
        let q = at
        for (const val of e.values) {
          if (e.type === 3) {
            v.setUint16(q, val, le)
            q += 2
          } else {
            v.setUint32(q, val, le)
            q += 4
          }
        }
      }
      if (bytes <= 4) write(o + 8)
      else {
        v.setUint32(o + 8, ifdOffset + extraPos, le)
        write(extraPos)
        extraPos += bytes + (bytes & 1)
      }
    })
    ifdOffsets.push(ifdOffset)
    nextPtrPositions.push(ifdOffset + 2 + entries.length * 12)
    push(buf)
  }

  const out = new Uint8Array(pos)
  let o = 0
  for (const c of chunks) {
    out.set(c, o)
    o += c.length
  }
  const ov = new DataView(out.buffer)
  ov.setUint32(4, ifdOffsets[0] ?? 0, le)
  nextPtrPositions.forEach((at, i) => ov.setUint32(at, ifdOffsets[i + 1] ?? 0, le))
  return out
}
