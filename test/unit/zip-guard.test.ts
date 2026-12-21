import { describe, it, expect } from 'vitest'
import JSZip from 'jszip'
import { assertArchiveSafe, readZipDirectory } from '../../src/core/zip-guard'
import { lieAboutSize, withZeroEntry } from '../helpers/zip-bomb'

const enc = (s: string) => new TextEncoder().encode(s)
const buffers = () => process.memoryUsage().arrayBuffers
const refusal = (p: Promise<unknown>) =>
  p.then(
    () => undefined,
    (e: { code?: string; details?: Record<string, unknown>; message?: string }) => e,
  )

async function build(files: Record<string, string | Uint8Array>, compression: 'STORE' | 'DEFLATE' = 'DEFLATE'): Promise<Uint8Array> {
  const zip = new JSZip()
  for (const [name, data] of Object.entries(files)) zip.file(name, data)
  return zip.generateAsync({ type: 'uint8array', compression })
}

const sample = () => build({ 'word/document.xml': '<w:document>' + 'hello '.repeat(5000) + '</w:document>', '[Content_Types].xml': '<Types/>', 'word/media/a.bin': new Uint8Array(1000).map((_, i) => (i * 7) & 255) })

/** Offsets of the EOCD record and of every central-directory record. */
function layout(b: Uint8Array) {
  const dv = new DataView(b.buffer, b.byteOffset, b.length)
  let eocd = b.length - 22
  while (dv.getUint32(eocd, true) !== 0x06054b50) eocd--
  const central: number[] = []
  let p = eocd - dv.getUint32(eocd + 12, true)
  while (dv.getUint32(p, true) === 0x02014b50) {
    central.push(p)
    p += 46 + dv.getUint16(p + 28, true) + dv.getUint16(p + 30, true) + dv.getUint16(p + 32, true)
  }
  return { dv, eocd, central }
}
const patched = (b: Uint8Array, fn: (dv: DataView, l: ReturnType<typeof layout>) => void): Uint8Array => {
  const out = b.slice()
  const l = layout(out)
  fn(l.dv, l)
  return out
}

for (const inflater of ['native', 'js'] as const) {
  describe(`archive guard (${inflater} inflater)`, () => {
    const check = (bytes: Uint8Array, limits?: Parameters<typeof assertArchiveSafe>[2], extra = {}) =>
      assertArchiveSafe(bytes, 'xlsx', limits, { inflater, ...extra })

    it('accepts an ordinary archive and reports what it counted', async () => {
      const bytes = await sample()
      const r = await check(bytes)
      expect(r?.entries).toBe(5) // three files and two folders
      expect(r?.inflated).toBe(enc('<w:document>' + 'hello '.repeat(5000) + '</w:document>').length + 8 + 1000)
    })

    it('counts stored entries by their size', async () => {
      const bytes = await build({ a: new Uint8Array(3000).fill(7) }, 'STORE')
      expect((await check(bytes))?.inflated).toBe(3000)
      const e = await refusal(check(bytes, { maxUncompressedBytes: 2000 }))
      expect(e?.code).toBe('ARCHIVE_TOO_LARGE')
      expect(e?.details).toMatchObject({ limit: 2000, reason: 'total' })
    })

    it('refuses a bomb whose headers lie about its size, stopping early and in bounded memory', { timeout: 60_000 }, async () => {
      const honest = await withZeroEntry(await sample(), 'xl/worksheets/sheet1.xml', 150_000_000)
      const bytes = lieAboutSize(honest, 'xl/worksheets/sheet1.xml', 1000)
      const before = buffers()
      const t0 = performance.now()
      const e = await refusal(check(bytes, { maxUncompressedBytes: 20_000_000, maxCompressionRatio: 1_000_000 }))
      expect(performance.now() - t0).toBeLessThan(3000)
      expect(buffers() - before).toBeLessThan(60_000_000)
      expect(e?.code).toBe('ARCHIVE_TOO_LARGE')
      expect(e?.message).toMatch(/XLSX.*unpacks to more than 19\.1 MB/)
      expect((e?.details as { inflated: number }).inflated).toBeGreaterThan(20_000_000)
      expect((e?.details as { inflated: number }).inflated).toBeLessThan(60_000_000) // stopped long before 150 MB
    })

    it('refuses an absurd real compression ratio once past the floor', async () => {
      const bytes = await withZeroEntry(await sample(), 'xl/worksheets/sheet1.xml', 12_000_000) // ~1000:1
      const e = await refusal(check(bytes))
      expect(e?.code).toBe('ARCHIVE_TOO_LARGE')
      expect(e?.details).toMatchObject({ reason: 'ratio', limit: 200, entry: 'xl/worksheets/sheet1.xml' })
      expect(e?.message).toMatch(/times larger than it is stored/)
    })

    it('honours the ratio limit and floor options', async () => {
      const bytes = await withZeroEntry(await sample(), 'x', 3_000_000)
      expect(await check(bytes)).toBeTruthy() // under the 10 MB floor
      expect((await refusal(check(bytes, undefined, { ratioFloor: 1_000_000 })))?.details).toMatchObject({ reason: 'ratio' })
      expect(await check(bytes, { maxCompressionRatio: 100_000 }, { ratioFloor: 1_000_000 })).toBeTruthy()
    })

    it('does not mistake big but ordinary data for a bomb', { timeout: 30_000 }, async () => {
      const noise = new Uint8Array(15_000_000)
      let x = 1
      for (let i = 0; i < noise.length; i++) {
        x = (x * 1103515245 + 12345) & 0x7fffffff
        noise[i] = 32 + ((x >> 16) % 90)
      }
      const r = await check(await build({ 'big.xml': noise }))
      expect(r?.inflated).toBe(15_000_000)
    })

    it('refuses from declared sizes alone, without inflating', async () => {
      const bytes = lieAboutSize(await sample(), 'word/document.xml', 4_000_000_000)
      const e = await refusal(assertArchiveSafe(bytes, 'docx', undefined, { inflater }))
      expect(e?.code).toBe('ARCHIVE_TOO_LARGE')
      expect(e?.message).toMatch(/DOCX.*claims to unpack to more than 1 GB/)
    })

    it('refuses too many entries', async () => {
      const files: Record<string, string> = {}
      for (let i = 0; i < 30; i++) files[`f${i}.txt`] = 'x'
      const bytes = await build(files)
      expect((await refusal(check(bytes, undefined, { maxEntries: 10 })))?.details).toMatchObject({ reason: 'entries', limit: 10 })
      expect(await check(bytes, undefined, { maxEntries: 30 })).toBeTruthy()
    })

    it('refuses more than 20 000 entries by default', { timeout: 60_000 }, async () => {
      const files: Record<string, string> = {}
      for (let i = 0; i < 20_001; i++) files[`f${i}`] = ''
      const e = await refusal(check(await build(files, 'STORE')))
      expect(e?.code).toBe('ARCHIVE_TOO_LARGE')
      expect(e?.details).toMatchObject({ reason: 'entries', limit: 20_000 })
    })

    it('refuses an archive with data in front of it (engines disagree about where it starts)', async () => {
      const honest = await withZeroEntry(await sample(), 'x', 8_000_000)
      const bytes = new Uint8Array(honest.length + 300)
      bytes.set(honest, 300)
      const e = await refusal(assertArchiveSafe(bytes, 'docx', undefined, { inflater }))
      expect(e?.code).toBe('ARCHIVE_INVALID')
      expect(e?.message).toMatch(/data before the archive/)
    })

    it('stops when aborted', async () => {
      const ac = new AbortController()
      ac.abort()
      await expect(check(await sample(), undefined, { signal: ac.signal })).rejects.toMatchObject({ name: 'AbortError' })
    })
  })
}

describe('archive guard: things that are not zips', () => {
  it('skips text, OLE and empty input without scanning the body', async () => {
    const big = new Uint8Array(200_000_000).fill(0x61)
    const t0 = performance.now()
    expect(await assertArchiveSafe(big, 'xlsx')).toBeUndefined()
    expect(performance.now() - t0).toBeLessThan(50)
    expect(await assertArchiveSafe(enc('a,b,c\n1,2,3\n'), 'xlsx')).toBeUndefined()
    expect(await assertArchiveSafe(new Uint8Array(0), 'xlsx')).toBeUndefined()
    const ole = new Uint8Array(4096)
    ole.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])
    ole.set([0x50, 0x4b, 0x05, 0x06], 3000) // a stray end-of-directory signature inside an .xls
    expect(await assertArchiveSafe(ole, 'xlsx')).toBeUndefined()
    expect(await assertArchiveSafe(ole, 'docx')).toBeUndefined()
  })

  it('does not treat a spreadsheet that does not start with PK as an archive (SheetJS would not)', async () => {
    const zipped = await sample()
    const junk = new Uint8Array(zipped.length + 10)
    junk.set(zipped, 10)
    expect(await assertArchiveSafe(junk, 'xlsx')).toBeUndefined()
  })

  it('leaves a truncated archive (no end record) to the engine', async () => {
    const bytes = await sample()
    expect(await assertArchiveSafe(bytes.slice(0, bytes.length - 30), 'docx')).toBeUndefined()
  })

  it('accepts an empty archive', async () => {
    const bytes = await new JSZip().generateAsync({ type: 'uint8array' })
    expect(await assertArchiveSafe(bytes, 'docx')).toEqual({ entries: 0, inflated: 0 })
  })
})

describe('central directory walker', () => {
  const invalid = async (bytes: Uint8Array) => {
    const e = await refusal(assertArchiveSafe(bytes, 'pptx'))
    expect(e?.code).toBe('ARCHIVE_INVALID')
    expect(e?.message).toMatch(/^This PPTX file /)
    return e
  }

  it('lists entries with real positions', async () => {
    const dir = readZipDirectory(await sample())!
    expect(dir.entries.map((e) => e.name).filter((n) => !n.endsWith('/')).sort()).toEqual(['[Content_Types].xml', 'word/document.xml', 'word/media/a.bin'])
    for (const e of dir.entries) expect(e.dataEnd).toBe(e.dataStart + e.compressedSize)
  })

  it('refuses a central directory outside the file', async () => {
    await invalid(patched(await sample(), (dv, l) => dv.setUint32(l.eocd + 16, 0x7fffffff, true)))
    await invalid(patched(await sample(), (dv, l) => dv.setUint32(l.eocd + 12, dv.getUint32(l.eocd + 12, true) + 100000, true)))
  })

  it('refuses a truncated central directory record', async () => {
    await invalid(patched(await sample(), (dv, l) => dv.setUint16(l.central.at(-1)! + 32, 60000, true))) // comment longer than the file
    await invalid(patched(await sample(), (dv, l) => dv.setUint16(l.central[0]! + 30, 60000, true))) // extra field too
  })

  it('refuses offsets that leave the file or miss the local header', async () => {
    await invalid(patched(await sample(), (dv, l) => dv.setUint32(l.central[0]! + 42, 0x00ffffff, true)))
    await invalid(patched(await sample(), (dv, l) => dv.setUint32(l.central[0]! + 42, 5, true))) // not a local header
  })

  it('refuses entry data that runs past the end of the archive', async () => {
    await invalid(patched(await sample(), (dv, l) => dv.setUint32(l.central[0]! + 20, 50_000_000, true)))
  })

  it('refuses absurdly long names and split archives', async () => {
    await invalid(patched(await sample(), (dv, l) => dv.setUint16(l.central[0]! + 28, 30_000, true)))
    await invalid(patched(await sample(), (dv, l) => dv.setUint16(l.eocd + 4, 1, true)))
    await invalid(patched(await sample(), (dv, l) => dv.setUint16(l.central[1]! + 34, 1, true)))
  })

  it('refuses entries that share bytes (overlapping-stream bombs)', async () => {
    await invalid(patched(await sample(), (dv, l) => dv.setUint32(l.central[1]! + 42, dv.getUint32(l.central[0]! + 42, true), true)))
  })

  it('refuses an end record that promises entries the directory does not have', async () => {
    await invalid(patched(await sample(), (dv, l) => dv.setUint32(l.central[0]!, 0, true)))
  })

  it('refuses ZIP64 markers as too large', async () => {
    const e1 = await refusal(assertArchiveSafe(patched(await sample(), (dv, l) => dv.setUint32(l.central[0]! + 24, 0xffffffff, true)), 'xlsx'))
    expect(e1?.code).toBe('ARCHIVE_TOO_LARGE')
    expect(e1?.details).toMatchObject({ reason: 'zip64' })
    const e2 = await refusal(assertArchiveSafe(patched(await sample(), (dv, l) => dv.setUint16(l.eocd + 10, 0xffff, true)), 'xlsx'))
    expect(e2?.code).toBe('ARCHIVE_TOO_LARGE')
  })

  it('never reads past the buffer for random garbage after a valid end record', async () => {
    const bytes = await sample()
    let x = 99
    for (let n = 0; n < 200; n++) {
      const fuzz = bytes.slice()
      const { central, eocd } = layout(fuzz)
      for (let k = 0; k < 4; k++) {
        x = (x * 1103515245 + 12345) & 0x7fffffff
        const at = central[0]! + (x % (eocd - central[0]! + 22))
        fuzz[at] = (x >> 8) & 255
      }
      await assertArchiveSafe(fuzz, 'docx', undefined, { ratioFloor: 1000 }).catch((e: { code?: string }) => {
        expect(['ARCHIVE_INVALID', 'ARCHIVE_TOO_LARGE']).toContain(e.code)
      })
    }
  })
})
