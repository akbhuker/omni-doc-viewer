import { describe, it, expect } from 'vitest'
import { scanTiff } from '../../src/core/renderers/tiff'
import { makeTiff } from '../helpers/tiff-fixtures'
import { RenderError } from '../../src/core/types'

function codeOf(fn: () => unknown): string | undefined {
  try {
    fn()
  } catch (e) {
    return e instanceof RenderError ? e.code : `other:${String(e)}`
  }
  return undefined
}

/** Overwrite the 32-bit count of the first IFD entry with `tag`. */
function patchCount(bytes: Uint8Array, tag: number, count: number): Uint8Array {
  const out = bytes.slice()
  const dv = new DataView(out.buffer)
  const le = out[0] === 0x49
  const off = dv.getUint32(4, le)
  const n = dv.getUint16(off, le)
  for (let i = 0; i < n; i++) {
    const eo = off + 2 + i * 12
    if (dv.getUint16(eo, le) === tag) dv.setUint32(eo + 4, count, le)
  }
  return out
}

describe('scanTiff', () => {
  it('lists the pages of a multi-page file in both byte orders', () => {
    for (const bigEndian of [false, true]) {
      const scan = scanTiff(makeTiff([{ width: 10, height: 20 }, { width: 30, height: 40 }, { width: 5, height: 5 }], { bigEndian }))
      expect(scan.pages.map((p) => [p.width, p.height])).toEqual([[10, 20], [30, 40], [5, 5]])
      expect(scan.skipped).toBe(0)
      expect(scan.pages.every((p) => !p.error)).toBe(true)
    }
  })

  it('skips reduced-resolution (thumbnail) IFDs', () => {
    const scan = scanTiff(makeTiff([{ width: 100, height: 100 }, { width: 10, height: 10, subfileType: 1 }, { width: 100, height: 100 }]))
    expect(scan.pages).toHaveLength(2)
    expect(scan.skipped).toBe(1)
  })

  it('shows reduced-resolution images when nothing else exists', () => {
    const scan = scanTiff(makeTiff([{ width: 10, height: 10, subfileType: 1 }]))
    expect(scan.pages).toHaveLength(1)
    expect(scan.skipped).toBe(0)
  })

  it('corrects the aspect of non-square pixels (fax 204 x 98 dpi) and ignores equal or absurd resolutions', () => {
    const fax = scanTiff(makeTiff([{ width: 1728, height: 1143, mode: 'bilevel', xres: 204, yres: 98, resUnit: 2 }])).pages[0]!
    expect(fax.aspect).toBeCloseTo((1728 * 98) / (1143 * 204), 4)
    expect(fax.displayWidth).toBe(1728)
    const square = scanTiff(makeTiff([{ width: 200, height: 100, xres: 300, yres: 300 }])).pages[0]!
    expect(square.aspect).toBeCloseTo(2, 6)
    const silly = scanTiff(makeTiff([{ width: 200, height: 100, xres: 1, yres: 100000 }])).pages[0]!
    expect(silly.aspect).toBeCloseTo(2, 6)
  })

  it('swaps the displayed size for rotated orientations', () => {
    const p = scanTiff(makeTiff([{ width: 200, height: 100, orientation: 6 }])).pages[0]!
    expect([p.displayWidth, p.displayHeight]).toEqual([100, 200])
    expect(p.aspect).toBeCloseTo(0.5, 6)
  })

  it('refuses absurd dimensions', () => {
    expect(codeOf(() => scanTiff(makeTiff([{ width: 40000, height: 10, mode: 'bilevel' }])))).toBe('TIFF_INVALID')
    expect(codeOf(() => scanTiff(makeTiff([{ width: 12000, height: 10000, mode: 'bilevel' }])))).toBe('TIFF_INVALID')
  })

  it('rejects non-TIFFs, BigTIFF and truncated headers', () => {
    expect(codeOf(() => scanTiff(new Uint8Array(0)))).toBe('TIFF_INVALID')
    expect(codeOf(() => scanTiff(Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8, 9])))).toBe('TIFF_INVALID')
    expect(codeOf(() => scanTiff(Uint8Array.from([0x49, 0x49, 43, 0, 8, 0, 0, 0, 0, 0, 0, 0])))).toBe('TIFF_INVALID')
    expect(codeOf(() => scanTiff(Uint8Array.from([0x49, 0x49, 42, 0, 0xff, 0xff, 0xff, 0x7f])))).toBe('TIFF_INVALID')
    const full = makeTiff([{ width: 10, height: 10 }])
    expect(codeOf(() => scanTiff(full.subarray(0, full.length - 40)))).toBe('TIFF_INVALID')
  })

  it('survives an IFD chain that loops back on itself', () => {
    const t = makeTiff([{ width: 10, height: 10 }, { width: 10, height: 10 }])
    const dv = new DataView(t.buffer, t.byteOffset)
    const first = dv.getUint32(4, true)
    const n = dv.getUint16(first, true)
    const second = dv.getUint32(first + 2 + n * 12, true)
    const n2 = dv.getUint16(second, true)
    dv.setUint32(second + 2 + n2 * 12, first, true) // second -> first
    const scan = scanTiff(t)
    expect(scan.pages).toHaveLength(2)
    expect(scan.chainBroken).toBe(true)
  })

  it('does not trust a tag that claims billions of values', () => {
    const t = makeTiff([{ width: 10, height: 10 }])
    for (const tag of [258, 273, 279]) {
      const scan = scanTiff(patchCount(t, tag, 0xffffffff))
      expect(scan.pages).toHaveLength(1)
    }
    // Without strip offsets there is nothing to decode: a message, not a hang.
    expect(scanTiff(patchCount(t, 273, 0xffffffff)).pages[0]!.error).toMatch(/no image data/i)
  })

  it('flags strips outside the file, unsupported compression and planar layouts instead of decoding them', () => {
    const t = makeTiff([{ width: 10, height: 10 }])
    const dv = new DataView(t.slice().buffer)
    const bad = t.slice()
    const bdv = new DataView(bad.buffer)
    const ifd = dv.getUint32(4, true)
    for (let i = 0; i < dv.getUint16(ifd, true); i++) {
      const eo = ifd + 2 + i * 12
      if (dv.getUint16(eo, true) === 273) bdv.setUint32(eo + 8, 0x7fffff00, true) // strip offset far past the end
    }
    expect(scanTiff(bad).pages[0]!.error).toMatch(/outside the file/i)
    const jpeg2000 = makeTiff([{ width: 10, height: 10, extra: [[259, 3, 1, 34712]] }])
    expect(scanTiff(jpeg2000).pages[0]!.error).toMatch(/compression/i)
    const planar = makeTiff([{ width: 10, height: 10, extra: [[284, 3, 1, 2]] }])
    expect(scanTiff(planar).pages[0]!.error).toMatch(/planar/i)
  })

  describe('running budgets across IFDs', () => {
    /** Entry offsets (file position of the 12-byte entry) of `tag` in every IFD of the chain. */
    function entriesOf(bytes: Uint8Array, tag: number): number[] {
      const dv = new DataView(bytes.buffer, bytes.byteOffset)
      const out: number[] = []
      let off = dv.getUint32(4, true)
      while (off) {
        const n = dv.getUint16(off, true)
        for (let i = 0; i < n; i++) if (dv.getUint16(off + 2 + i * 12, true) === tag) out.push(off + 2 + i * 12)
        off = dv.getUint32(off + 2 + n * 12, true)
      }
      return out
    }

    /** Give every page a huge strip-offset array (tag 273, LONG). `at(i)` picks where each array lives. */
    function withBigArrays(pages: number, count: number, fileLength: number, at: (i: number) => number): Uint8Array {
      const base = makeTiff(Array.from({ length: pages }, () => ({ width: 4, height: 4 })))
      const out = new Uint8Array(Math.max(fileLength, base.length))
      out.set(base)
      const dv = new DataView(out.buffer)
      entriesOf(out, 273).forEach((eo, i) => {
        dv.setUint32(eo + 4, count, true)
        dv.setUint32(eo + 8, at(i), true)
      })
      return out
    }

    /** Count the 32-bit reads `fn` makes. Work done is load-independent, unlike the time it takes. */
    function countU32Reads(fn: () => void): number {
      const orig = DataView.prototype.getUint32
      let n = 0
      DataView.prototype.getUint32 = function (this: DataView, ...a: Parameters<DataView['getUint32']>) {
        n++
        return orig.apply(this, a)
      }
      try {
        fn()
      } finally {
        DataView.prototype.getUint32 = orig
      }
      return n
    }

    it('fails once the values read across all IFDs pass the budget (each tag is individually under its cap)', () => {
      // 6 pages x 2M LONGs (8 MB each, disjoint regions): every tag is allowed, the sum is not.
      const start = 1_000_000
      const bytes = withBigArrays(6, 2_000_000, start + 6 * 8_000_000, (i) => start + i * 8_000_000)
      let code: string | undefined
      const reads = countU32Reads(() => { code = codeOf(() => scanTiff(bytes)) })
      expect(code).toBe('TIFF_INVALID')
      // The 32 MB budget admits four 8 MB arrays (8M reads) and stops before reading the fifth; reading all six would take 12M.
      expect(reads).toBeLessThan(8_100_000)
      expect(reads).toBeGreaterThan(1_000_000) // the count really sees the scan's reads (not 0 because it reads another way)
    }, 60_000)

    it('rejects value ranges that overlap ones already read', () => {
      // 50 pages all pointing their 12 MB array at the same bytes: cheap for the attacker, not for us.
      const bytes = withBigArrays(50, 3_000_000, 14_000_000, () => 1_000_000)
      let code: string | undefined
      const reads = countU32Reads(() => { code = codeOf(() => scanTiff(bytes)) })
      expect(code).toBe('TIFF_INVALID')
      expect(reads).toBeLessThan(3_100_000) // stops at the second array; reading all 50 would take 150M
      expect(reads).toBeGreaterThan(1_000_000) // the count really sees the scan's reads (not 0 because it reads another way)
    }, 60_000)

    it('rejects IFDs that overlap each other', () => {
      const t = makeTiff([{ width: 4, height: 4 }, { width: 4, height: 4 }])
      const dv = new DataView(t.buffer, t.byteOffset)
      const first = dv.getUint32(4, true)
      const n = dv.getUint16(first, true)
      dv.setUint32(first + 2 + n * 12, first + 6, true) // next IFD starts inside this one
      expect(codeOf(() => scanTiff(t))).toBe('TIFF_INVALID')
    })

    it('counts every IFD visited, thumbnails and non-image directories included, toward the chain limit', () => {
      const t = makeTiff(Array.from({ length: 30_000 }, () => ({ width: 4, height: 4 })))
      for (const eo of entriesOf(t, 256)) new DataView(t.buffer, t.byteOffset).setUint16(eo, 999, true) // no width: not images
      const t0 = performance.now()
      const scan = (() => {
        try {
          return scanTiff(t)
        } catch (e) {
          return e as RenderError
        }
      })()
      // Nothing to show, and it gave up long before the end of the chain.
      expect(scan).toBeInstanceOf(RenderError)
      expect(performance.now() - t0).toBeLessThan(2000)
      const thumbs = scanTiff(makeTiff(Array.from({ length: 12_000 }, () => ({ width: 4, height: 4, subfileType: 1 }))))
      expect(thumbs.tooMany).toBe(true)
      expect(thumbs.ifdsVisited).toBeLessThanOrEqual(10_000)
    })
  })
})
