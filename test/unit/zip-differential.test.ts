import { describe, it, expect } from 'vitest'
import JSZip from 'jszip'
import * as XLSX from '@e965/xlsx'
import { assertArchiveSafe } from '../../src/core/zip-guard'
import { craftZip, rawDeflate, stored, type CraftEntry } from '../helpers/zip-craft'

const BOMB = 60_000_000
const buffers = () => process.memoryUsage().arrayBuffers

/** Size of every file the SheetJS zip reader (the one XLSX.read uses) produces. */
const sheetJsSizes = (bytes: Uint8Array): Record<string, number> => {
  const cfb = XLSX.CFB.read(bytes, { type: 'buffer' })
  const out: Record<string, number> = {}
  ;(cfb.FullPaths as string[]).forEach((p, i) => {
    const c = cfb.FileIndex[i]?.content as ArrayLike<number> | undefined
    if (c && !p.endsWith('/')) out[p.replace(/^Root Entry\//, '')] = c.length
  })
  return out
}
/** Bytes JSZip's inflater produces for one entry before it finishes or fails (it checks the size only at the end). */
const jszipInflated = async (bytes: Uint8Array, name: string): Promise<number> => {
  const zip = await JSZip.loadAsync(bytes)
  const helper = (zip.file(name) as unknown as { internalStream(t: 'uint8array'): any }).internalStream('uint8array')
  return new Promise((resolve) => {
    let n = 0
    helper.on('data', (c: Uint8Array) => (n += c.length)).on('error', () => resolve(n)).on('end', () => resolve(n))
    helper.resume()
  })
}
/** A data descriptor with the signature, which makes SheetJS only log (not throw) when sizes disagree. */
const descriptor = (csize: number, usize: number): Uint8Array => {
  const d = new Uint8Array(16)
  const dv = new DataView(d.buffer)
  dv.setUint32(0, 0x08074b50, true)
  dv.setUint32(8, csize, true)
  dv.setUint32(12, usize, true)
  return d
}
const cat = (a: Uint8Array, b: Uint8Array): Uint8Array => {
  const o = new Uint8Array(a.length + b.length)
  o.set(a)
  o.set(b, a.length)
  return o
}
const guard = (bytes: Uint8Array, format: 'xlsx' | 'docx' = 'xlsx') =>
  assertArchiveSafe(bytes, format).then(
    (r) => ({ ok: true as const, r }),
    (e: { code?: string }) => ({ ok: false as const, code: e.code }),
  )

describe('what the engines really read, against what the guard accepts', () => {
  it('central says STORED, local says DEFLATE: SheetJS inflates the bomb, JSZip does not', { timeout: 60_000 }, async () => {
    const bomb = await rawDeflate(BOMB)
    // Central: stored, honest sizes. Local: deflate and the real inflated size (SheetJS allocates that much).
    const bytes = craftZip([
      stored('a.txt', 'hi'),
      { name: 'xl/bomb.xml', data: cat(bomb, descriptor(bomb.length, bomb.length)), size: bomb.length, csize: bomb.length, method: 0, flags: 8, local: { method: 8, usize: BOMB } },
    ])
    const before = buffers()
    const t0 = performance.now()
    expect(sheetJsSizes(bytes)['xl/bomb.xml']).toBe(BOMB) // SheetJS trusts the local method and size
    console.log(`EVIDENCE SheetJS inflated ${BOMB} bytes from a ${bomb.length}-byte "stored" entry in ${Math.round(performance.now() - t0)} ms, +${buffers() - before} bytes of buffers`)
    expect(await jszipInflated(bytes, 'xl/bomb.xml')).toBe(bomb.length) // JSZip trusts the central method: no inflation
    expect(await guard(bytes)).toEqual({ ok: false, code: 'ARCHIVE_INVALID' })
  })

  it('central csize shorter than the real deflate stream: SheetJS ignores csize and inflates it all', { timeout: 60_000 }, async () => {
    const bomb = await rawDeflate(BOMB)
    const bytes = craftZip([
      { name: 'xl/bomb.xml', data: cat(bomb, descriptor(1000, 1000)), size: 1000, csize: 1000, flags: 8, local: { usize: BOMB } },
    ])
    const t0 = performance.now()
    expect(sheetJsSizes(bytes)['xl/bomb.xml']).toBe(BOMB) // never looks at csize: inflates to the end of the stream
    console.log(`EVIDENCE SheetJS decoded the whole ${bomb.length}-byte stream although csize said 1000, ${Math.round(performance.now() - t0)} ms`)
    expect(await jszipInflated(bytes, 'xl/bomb.xml')).toBeLessThan(1_000_000) // JSZip honours csize
    expect(await guard(bytes)).toEqual({ ok: false, code: 'ARCHIVE_INVALID' })
  })

  it('data after a valid end record: JSZip and SheetJS scan the whole file for it', { timeout: 60_000 }, async () => {
    const bomb = await rawDeflate(BOMB)
    const bytes = craftZip([{ name: 'word/bomb.xml', data: bomb, size: 1000 }], { trailing: new Uint8Array(70_000).fill(0x20) })
    const t0 = performance.now()
    expect(await jszipInflated(bytes, 'word/bomb.xml')).toBe(BOMB)
    console.log(`EVIDENCE JSZip found the end record 70 KB from the end and inflated ${BOMB} bytes in ${Math.round(performance.now() - t0)} ms`)
    expect(await guard(bytes, 'docx')).toMatchObject({ ok: false })
  })
})

// ---------------------------------------------------------------------------------------------------------------
// The rules that close those differentials: the headers must agree, so every engine reads what the guard counted.

const refused = async (bytes: Uint8Array, format: 'xlsx' | 'docx' | 'pptx' = 'docx', options = {}) => {
  try {
    await assertArchiveSafe(bytes, format, undefined, options)
    return undefined
  } catch (e) {
    return e as { code?: string; message?: string; details?: Record<string, unknown> }
  }
}
const text = (s: string) => new TextEncoder().encode(s)
const ok = stored('a.txt', 'hello')
const deflated = async (content: Uint8Array, name = 'b.xml') => {
  const data = await rawDeflate(content)
  return { name, data, size: content.length } satisfies CraftEntry
}

describe('local header must repeat the central directory', () => {
  it('accepts a consistent archive, including a data descriptor with zero local sizes', async () => {
    const d = await deflated(text('<a>'.repeat(100)))
    expect(await refused(craftZip([ok, d]))).toBeUndefined()
    const withDescriptor = { ...d, data: cat(d.data, descriptor(d.data.length, d.size)), csize: d.data.length, flags: 8, local: { csize: 0, usize: 0 } }
    expect(await refused(craftZip([ok, withDescriptor]))).toBeUndefined()
  })

  it('refuses a different method in either direction', async () => {
    const d = await deflated(text('hello hello hello'))
    expect((await refused(craftZip([{ ...d, method: 0, local: { method: 8 } }])))?.message).toMatch(/compression method/)
    expect((await refused(craftZip([{ ...d, method: 8, local: { method: 0 } }])))?.code).toBe('ARCHIVE_INVALID')
    expect((await refused(craftZip([{ ...d, local: { method: 12 } }])))?.code).toBe('ARCHIVE_INVALID')
  })

  it('refuses different flags (data descriptor, encryption)', async () => {
    const d = await deflated(text('hello hello hello'))
    expect((await refused(craftZip([{ ...d, flags: 0, local: { flags: 8 } }])))?.message).toMatch(/flags/)
    expect((await refused(craftZip([{ ...d, flags: 8, local: { flags: 0 }, csize: d.data.length }])))?.message).toMatch(/flags/)
    expect((await refused(craftZip([{ ...d, flags: 0, local: { flags: 1 } }])))?.code).toBe('ARCHIVE_INVALID')
    expect((await refused(craftZip([{ ...d, flags: 0x40, local: { flags: 0 } }])))?.code).toBe('ARCHIVE_INVALID')
  })

  it('refuses different sizes when there is no data descriptor', async () => {
    const d = await deflated(text('hello hello hello'))
    expect((await refused(craftZip([{ ...d, local: { csize: d.data.length + 1 } }])))?.message).toMatch(/sizes/)
    expect((await refused(craftZip([{ ...d, local: { usize: 5_000_000_000 } }])))?.message).toMatch(/sizes/)
  })

  it('refuses a local size that differs even when a data descriptor is present (SheetJS allocates it)', async () => {
    const d = await deflated(text('hello hello hello'))
    const e = { ...d, flags: 8, csize: d.data.length }
    expect(await refused(craftZip([{ ...e, local: { usize: 3_000_000_000 } }]))).toMatchObject({ code: 'ARCHIVE_INVALID' })
    expect(await refused(craftZip([{ ...e, local: { csize: 7 } }]))).toMatchObject({ code: 'ARCHIVE_INVALID' })
    expect(await refused(craftZip([{ ...e, local: { csize: 0, usize: 0 } }]))).toBeUndefined()
  })

  it('refuses a different name, of the same or another length', async () => {
    const d = await deflated(text('hello hello hello'), 'word/document.xml')
    expect((await refused(craftZip([{ ...d, local: { name: 'word/documentXxml' } }])))?.message).toMatch(/name/)
    expect((await refused(craftZip([{ ...d, local: { name: 'a.xml' } }])))?.message).toMatch(/name/)
  })

  it('refuses stored entries whose two sizes differ', async () => {
    expect((await refused(craftZip([{ name: 'a', data: text('hello'), size: 1000, method: 0 }])))?.message).toMatch(/stored size/)
  })

  it('refuses a ZIP64 extra field in either header (SheetJS lets it override the sizes)', async () => {
    const zip64 = new Uint8Array(20)
    new DataView(zip64.buffer).setUint16(0, 1, true)
    new DataView(zip64.buffer).setUint16(2, 16, true)
    const d = await deflated(text('hello hello hello'))
    for (const entry of [{ ...d, extra: zip64 }, { ...d, local: { extra: zip64 } }]) {
      const e = await refused(craftZip([entry]))
      expect(e).toMatchObject({ code: 'ARCHIVE_TOO_LARGE', details: { reason: 'zip64' } })
    }
    const timestamp = new Uint8Array([0x55, 0x54, 5, 0, 1, 0, 0, 0, 0]) // an ordinary extra field is fine
    expect(await refused(craftZip([{ ...d, extra: timestamp }]))).toBeUndefined()
  })
})

describe('end record and directory must agree', () => {
  it('refuses entry counts that disagree (SheetJS reads "on this disk", JSZip the records)', async () => {
    const entries = [ok, stored('b.txt', 'x')]
    expect((await refused(craftZip(entries, { eocdOnDisk: 1 })))?.message).toMatch(/entry counts disagree/)
    expect((await refused(craftZip(entries, { eocdOnDisk: 5, eocdTotal: 5 })))?.message).toMatch(/fewer central directory records/)
  })

  it('refuses extra records the end record does not count, and stray bytes before it', async () => {
    const entries = [ok, stored('b.txt', 'x'), stored('c.txt', 'y')]
    expect((await refused(craftZip(entries, { eocdOnDisk: 2, eocdTotal: 2 })))?.message).toMatch(/more central directory records/)
    expect((await refused(craftZip(entries, { gap: new Uint8Array(8) })))?.code).toBe('ARCHIVE_INVALID')
  })

  it('refuses data in front of the archive, for docx and pptx (JSZip shifts offsets, SheetJS does not)', async () => {
    const bytes = craftZip([ok], { prefix: new Uint8Array(100).fill(0x41) })
    for (const format of ['docx', 'pptx'] as const) expect(await refused(bytes, format)).toMatchObject({ code: 'ARCHIVE_INVALID', message: expect.stringMatching(/data before the archive/) })
    // a spreadsheet is only read as an archive by SheetJS when it starts with PK, and this one does not
    expect(await refused(bytes, 'xlsx')).toBeUndefined()
  })

  it('refuses any tail after the end record, however long (JSZip would still find the record)', { timeout: 60_000 }, async () => {
    const bomb = await rawDeflate(BOMB)
    const bytes = craftZip([{ name: 'word/bomb.xml', data: bomb, size: 1000 }], { trailing: new Uint8Array(70_000).fill(0x20) })
    expect(await refused(bytes)).toMatchObject({ code: 'ARCHIVE_INVALID' })
    expect(await refused(craftZip([ok], { trailing: new Uint8Array(70_000).fill(0x20) }))).toMatchObject({ code: 'ARCHIVE_INVALID' })
  })

  it('still counts every record when a name is repeated (JSZip keeps the last, SheetJS reads all)', { timeout: 60_000 }, async () => {
    const bomb = await rawDeflate(BOMB)
    const bytes = craftZip([{ name: 'x.xml', data: bomb, size: bomb.length * 2, csize: bomb.length }, stored('x.xml', 'hi')], {})
    expect(await refused(bytes, 'xlsx')).toMatchObject({ code: 'ARCHIVE_TOO_LARGE' })
  })
})

for (const inflater of ['auto', 'js', 'native'] as const) {
  const mode = inflater === 'auto' ? {} : { inflater }
  describe(`deflate data must be exactly the entry's bytes (${inflater} inflater)`, () => {
    const run = (bytes: Uint8Array) => refused(bytes, 'docx', mode)

    // Node's own DecompressionStream ignores them, so forcing it can't catch this; the default mode (which probes it) must.
    it.skipIf(inflater === 'native')('refuses bytes after the end of the stream, inside the entry', async () => {
      const d = await deflated(text('hello hello hello'))
      const padded = { ...d, data: cat(d.data, new Uint8Array(3)) }
      expect(await run(craftZip([padded]))).toMatchObject({ code: 'ARCHIVE_INVALID', details: { reason: 'deflate', entry: 'b.xml' } })
    })

    it('refuses a stream that ends before the entry does, or is cut short', async () => {
      const d = await deflated(text('hello hello hello'.repeat(500)))
      expect(await run(craftZip([{ ...d, data: d.data.subarray(0, d.data.length - 3) }]))).toMatchObject({ code: 'ARCHIVE_INVALID' })
      expect(await run(craftZip([{ ...d, data: d.data.subarray(0, 4) }]))).toMatchObject({ code: 'ARCHIVE_INVALID' })
    })

    it('refuses a deflate entry with no data at all (SheetJS would read on into the next header)', async () => {
      expect(await run(craftZip([{ name: 'a', data: new Uint8Array(0), size: 0 }, ok]))).toMatchObject({ code: 'ARCHIVE_INVALID' })
    })

    it('refuses a stream cut by a lying central csize, bomb or not (the engine-side evidence above)', { timeout: 60_000 }, async () => {
      const bomb = await rawDeflate(BOMB)
      expect(await run(craftZip([{ name: 'a.xml', data: bomb, size: 1000, csize: 1000, local: { csize: 1000 } }]))).toMatchObject({ code: 'ARCHIVE_INVALID' })
    })

    it('measures streams of every kind exactly', async () => {
      const { deflateRawSync, constants } = await import('node:zlib')
      let x = 5
      const noise = new Uint8Array(300_000).map(() => ((x = (x * 1103515245 + 12345) & 0x7fffffff) >> 16) & 255)
      const prose = text('the quick brown fox jumps over the lazy dog. '.repeat(8000))
      const samples: Array<[string, Uint8Array, Record<string, number>]> = [
        ['empty', new Uint8Array(0), {}],
        ['one byte', new Uint8Array([7]), {}],
        ['noise level 6', noise, { level: 6 }],
        ['noise stored', noise, { level: 0 }],
        ['prose fixed codes', prose, { strategy: constants.Z_FIXED }],
        ['prose huffman only', prose, { strategy: constants.Z_HUFFMAN_ONLY }],
        ['prose rle', prose, { strategy: constants.Z_RLE }],
        ['prose level 9', prose, { level: 9 }],
        ['zeros', new Uint8Array(3_000_000), { level: 9 }],
      ]
      for (const [label, content, opts] of samples) {
        const data = new Uint8Array(deflateRawSync(content, opts))
        const entry = { name: 'f', data, size: content.length }
        const r = await assertArchiveSafe(craftZip([entry]), 'docx', undefined, mode)
        expect(r?.inflated, label).toBe(content.length)
      }
    })
  })
}

describe('the JS counting inflater', () => {
  it('agrees with zlib on damaged streams: whatever it accepts, zlib inflates to the same size', async () => {
    const { deflateRawSync, inflateRawSync } = await import('node:zlib')
    const prose = text('the quick brown fox jumps over the lazy dog, again and again. '.repeat(3000))
    const base = new Uint8Array(deflateRawSync(prose, { level: 9 }))
    let x = 42
    const rnd = (n: number) => ((x = (x * 1103515245 + 12345) & 0x7fffffff) >> 8) % n
    let accepted = 0
    for (let n = 0; n < 400; n++) {
      const data = base.slice()
      for (let k = 0, hits = 1 + rnd(3); k < hits; k++) data[rnd(data.length)]! ^= 1 << rnd(8)
      const cut = rnd(4) === 0 ? data.subarray(0, data.length - rnd(5)) : data
      let counted: number | undefined
      try {
        counted = (await assertArchiveSafe(craftZip([{ name: 'f', data: cut, size: prose.length }]), 'docx', undefined, { inflater: 'js' }))?.inflated
      } catch (e) {
        expect((e as { code?: string }).code).toBe('ARCHIVE_INVALID')
      }
      if (counted === undefined) continue
      accepted++
      expect(inflateRawSync(cut).length).toBe(counted)
    }
    expect(accepted).toBeGreaterThan(0)
  })

  it('is fast enough to be the fallback', { timeout: 60_000 }, async () => {
    const { deflateRawSync } = await import('node:zlib')
    let x = 1
    const rows = Array.from({ length: 4000 }, (_, r) => `<row r="${r}">${Array.from({ length: 12 }, (_, c) => `<c r="${c}${r}"><v>${(x = (x * 1103515245 + 12345) & 0x7fffffff) % (c % 3 ? 10 : 100)}</v></c>`).join('')}</row>`).join('')
    const block = text(rows)
    const content = new Uint8Array(block.length * 12)
    for (let i = 0; i < 12; i++) content.set(block, i * block.length)
    const data = new Uint8Array(deflateRawSync(content))
    const t0 = performance.now()
    const r = await assertArchiveSafe(craftZip([{ name: 'f', data, size: content.length }]), 'docx', undefined, { inflater: 'js' })
    const ms = performance.now() - t0
    console.log(`JS counting inflater: ${(content.length / 1e6).toFixed(0)} MB (${(data.length / 1e6).toFixed(1)} MB compressed) in ${ms.toFixed(0)} ms`)
    expect(r?.inflated).toBe(content.length)
  })
})

describe('end-of-archive record: the guard picks the same one as the engines', () => {
  const small = (): Uint8Array => craftZip([stored('word/document.xml', '<w:document/>')])
  const code = (p: Promise<unknown>) => p.then(() => 'ok', (e: { code?: string }) => e.code ?? String(e))
  const withComment = (zip: Uint8Array, comment: Uint8Array): Uint8Array => {
    const out = new Uint8Array(zip.length + comment.length)
    out.set(zip)
    out.set(comment, zip.length)
    new DataView(out.buffer).setUint16(zip.length - 2, comment.length, true) // the record's comment length
    return out
  }

  it('still accepts a normal archive, also with a comment', async () => {
    expect(await code(assertArchiveSafe(small(), 'docx'))).toBe('ok')
    expect(await code(assertArchiveSafe(withComment(small(), new TextEncoder().encode('made by a tool')), 'docx'))).toBe('ok')
  })

  it('refuses a truncated record signature in the last bytes (engines scan from the final 4 bytes)', async () => {
    const tail = new Uint8Array([0x50, 0x4b, 0x05, 0x06, 0, 0, 0, 0])
    const bytes = new Uint8Array(small().length + tail.length)
    bytes.set(small())
    bytes.set(tail, bytes.length - tail.length)
    expect(await code(assertArchiveSafe(bytes, 'docx'))).toBe('ARCHIVE_INVALID')
  })

  it('refuses data after the record, and a second record hidden in the comment', async () => {
    expect(await code(assertArchiveSafe(craftZip([stored('a.xml', 'x'.repeat(10))], { trailing: new Uint8Array(30) }), 'docx'))).toBe('ARCHIVE_INVALID')
    // A complete fake record inside the comment: the last signature is the fake one, which doesn't end the file.
    const fake = new Uint8Array(40)
    fake.set([0x50, 0x4b, 0x05, 0x06])
    expect(await code(assertArchiveSafe(withComment(small(), fake), 'docx'))).toBe('ARCHIVE_INVALID')
  })
})
